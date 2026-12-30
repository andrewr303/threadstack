import { describe, expect, it, vi } from "vitest";
import { buildLoginShellScript, executeInContainer, executeInSandbox } from "./exec.js";

function stream(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function fixture(exitCode = 0) {
  const bytes = new TextEncoder().encode("hello 🌎\n");
  const exec = vi.fn().mockResolvedValue({
    stdout: stream(bytes.slice(0, 7), bytes.slice(7)),
    stderr: stream(new TextEncoder().encode("warning\n")),
    exitCode: Promise.resolve(exitCode),
  });
  const files = { writeFile: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined) };
  return { container: { exec }, files };
}

describe("bridge exec", () => {
  it("runs a quoted login shell with a process-group timeout and explicit cwd", async () => {
    const { container, files } = fixture();
    await executeInContainer(container, files, {
      command: "claude",
      args: ["--version", "a'b"],
      cwd: "/workspace/paperclip",
      env: { PAPERCLIP_TEST_FLAG: "1" },
      timeoutMs: 12_345,
    });
    expect(container.exec).toHaveBeenCalledTimes(1);
    const [argv, options] = container.exec.mock.calls[0];
    expect(argv.slice(0, 5)).toEqual(["timeout", "--kill-after=5", "12.345s", "sh", "-lc"]);
    expect(options).toEqual({ cwd: "/", stdout: "pipe", stderr: "pipe" });
    const script = argv[5];
    expect(script).toContain(". /etc/profile");
    expect(script).not.toContain("nvm.sh");
    expect(script).not.toContain("NVM_DIR");
    expect(script).toContain("cd '/workspace/paperclip'");
    expect(script).toContain("PAPERCLIP_TEST_FLAG='1'");
    expect(script).toContain("'claude' '--version' 'a'\"'\"'b'");
    expect(script).not.toContain("<");
    expect(files.writeFile).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it("streams both channels without corrupting split UTF-8 characters", async () => {
    const { container, files } = fixture();
    const onOutput = vi.fn();
    const result = await executeInContainer(container, files, {
      command: "echo", args: ["hello"], timeoutMs: 5_000, onOutput,
    });
    expect(result.stdout).toBe("hello 🌎\n");
    expect(result.stderr).toBe("warning\n");
    expect(onOutput.mock.calls.filter(([kind]) => kind === "stdout").map(([, text]) => text).join("")).toBe(result.stdout);
    expect(onOutput).toHaveBeenCalledWith("stderr", result.stderr);
  });

  it("stages stdin through Files and cleans it up even if exec fails", async () => {
    const { container, files } = fixture();
    container.exec.mockRejectedValue(new Error("launch failed"));
    await expect(executeInContainer(container, files, {
      command: "cat", args: [], timeoutMs: 5_000, stdin: "payload-bytes",
    })).rejects.toThrow("launch failed");
    const [stdinPath, stdinPayload] = files.writeFile.mock.calls[0];
    expect(stdinPath).toMatch(/^\/tmp\/\.paperclip-bridge-stdin-/);
    expect(stdinPayload).toBe("payload-bytes");
    expect(container.exec.mock.calls[0][0][5]).toContain(`< '${stdinPath}'`);
    expect(files.remove).toHaveBeenCalledWith(stdinPath, { force: true });
  });

  it("preserves a command's own immediate exit 124", async () => {
    const { container, files } = fixture(124);
    const result = await executeInContainer(container, files, {
      command: "false", args: [], timeoutMs: 5_000,
    });
    expect(result).toMatchObject({ exitCode: 124, timedOut: false });
  });

  it("uses the default named queue only for named sessions", async () => {
    const exec = vi.fn();
    const sandbox = { exec } as never;
    await executeInSandbox({ sandbox, command: "pwd", sessionStrategy: "named" });
    await executeInSandbox({ sandbox, command: "pwd", sessionStrategy: "default", sessionId: "ignored" });
    expect(exec.mock.calls[0][0].sessionId).toBe("paperclip");
    expect(exec.mock.calls[1][0].sessionId).toBeUndefined();
  });

  it("rejects invalid environment variable keys in the login-shell wrapper", () => {
    expect(() => buildLoginShellScript({
      command: "pwd", args: [], env: { "bad-key": "1" },
    })).toThrow("Invalid sandbox environment variable key: bad-key");
  });
});
