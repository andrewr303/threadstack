import type { Files } from "@cloudflare/sandbox";
import { shellQuote } from "./helpers.js";
import { DEFAULT_SESSION_ID, DEFAULT_TIMEOUT_MS, type CloudflareSandbox } from "./sandboxes.js";
import type { SessionStrategy } from "./sessions.js";

export interface BridgeExecuteParams {
  sandbox: CloudflareSandbox;
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string | null;
  timeoutMs?: number;
  sessionStrategy: SessionStrategy;
  sessionId?: string;
  onOutput?: (stream: "stdout" | "stderr", data: string) => void | Promise<void>;
}

function isValidShellEnvKey(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

export function buildLoginShellScript(input: {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdinFile?: string | null;
}): string {
  const env = input.env ?? {};
  for (const key of Object.keys(env)) {
    if (!isValidShellEnvKey(key)) {
      throw new Error(`Invalid sandbox environment variable key: ${key}`);
    }
  }

  const envArgs = Object.entries(env)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([key, value]) => `${key}=${shellQuote(value)}`);
  const commandParts = [shellQuote(input.command), ...input.args.map(shellQuote)].join(" ");
  const stdinRedirect = input.stdinFile ? ` < ${shellQuote(input.stdinFile)}` : "";
  // Source the common login profiles before exec so the command runs with the
  // interactive-shell PATH. The wrapper sources no `nvm.sh`; the sandbox image
  // supplies node on the PATH.
  const lines = [
    'if [ -f /etc/profile ]; then . /etc/profile >/dev/null 2>&1 || true; fi',
    'if [ -f "$HOME/.profile" ]; then . "$HOME/.profile" >/dev/null 2>&1 || true; fi',
    'if [ -f "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile" >/dev/null 2>&1 || true; elif [ -f "$HOME/.bashrc" ]; then . "$HOME/.bashrc" >/dev/null 2>&1 || true; fi',
    'if [ -f "$HOME/.zprofile" ]; then . "$HOME/.zprofile" >/dev/null 2>&1 || true; fi',
  ];
  if (input.cwd) {
    lines.push(`cd ${shellQuote(input.cwd)}`);
  }
  const execLine = envArgs.length > 0
    ? `exec env ${envArgs.join(" ")} ${commandParts}${stdinRedirect}`
    : `exec ${commandParts}${stdinRedirect}`;
  lines.push(execLine);
  return lines.join(" && ");
}

export interface ContainerCommand {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string | null;
  timeoutMs: number;
  sessionId?: string;
  onOutput?: BridgeExecuteParams["onOutput"];
}

export async function executeInSandbox(params: BridgeExecuteParams) {
  const { sandbox, sessionStrategy, sessionId, args, timeoutMs, ...command } = params;
  return sandbox.exec({
    ...command,
    args: args ?? [],
    timeoutMs: timeoutMs ?? DEFAULT_TIMEOUT_MS,
    sessionId: sessionStrategy === "named" ? sessionId?.trim() || DEFAULT_SESSION_ID : undefined,
  });
}

async function collectOutput(
  stream: ReadableStream<Uint8Array> | null,
  name: "stdout" | "stderr",
  onOutput: ContainerCommand["onOutput"],
): Promise<string> {
  if (!stream) return "";
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    const part = decoder.decode(chunk, { stream: true });
    text += part;
    if (part) await onOutput?.(name, part);
  }
  const tail = decoder.decode();
  if (tail) await onOutput?.(name, tail);
  return text + tail;
}

export async function executeInContainer(
  container: Pick<Container, "exec">,
  files: Pick<Files, "writeFile" | "remove">,
  command: ContainerCommand,
) {
  const stdinFile = command.stdin ? `/tmp/.paperclip-bridge-stdin-${crypto.randomUUID()}` : null;
  const script = buildLoginShellScript({ ...command, stdinFile });
  const timeoutMs = command.timeoutMs > 0 ? command.timeoutMs : DEFAULT_TIMEOUT_MS;
  try {
    if (stdinFile && command.stdin) await files.writeFile(stdinFile, command.stdin);
    // A Container.exec abort signal kills only the shell. GNU timeout also
    // signals the process group so children don't keep the output pipes open.
    const started = Date.now();
    const proc = await container.exec(
      ["timeout", "--kill-after=5", `${timeoutMs / 1000}s`, "sh", "-lc", script],
      { cwd: "/", stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      collectOutput(proc.stdout, "stdout", command.onOutput),
      collectOutput(proc.stderr, "stderr", command.onOutput),
      proc.exitCode,
    ]);
    const timedOut = (exitCode === 124 || exitCode === 137) && Date.now() - started >= timeoutMs;
    return {
      stdout,
      stderr: timedOut ? stderr + `Command timed out after ${timeoutMs}ms\n` : stderr,
      exitCode: timedOut ? null : exitCode,
      timedOut,
      signal: null,
    };
  } finally {
    if (stdinFile) await files.remove(stdinFile, { force: true }).catch(() => undefined);
  }
}
