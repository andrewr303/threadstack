import type { Sandbox } from "./sandbox.js";
import { buildLeaseSandboxId, buildSentinelPath, isTimeoutError } from "./helpers.js";

export interface BridgeEnv {
  Sandbox: DurableObjectNamespace<Sandbox>;
  BRIDGE_AUTH_TOKEN?: string;
}

export type CloudflareSandbox = DurableObjectStub<Sandbox>;

export interface BridgeLeaseConfig {
  keepAlive: boolean;
  sleepAfter: string;
}

export const DEFAULT_REMOTE_CWD = "/workspace/paperclip";
export const DEFAULT_SESSION_ID = "paperclip";
export const DEFAULT_TIMEOUT_MS = 300_000;
export const LEASE_SENTINEL_FILE = ".paperclip-lease.json";

export function toJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

export function toErrorResponse(status: number, error: string, message: string, details?: unknown): Response {
  return toJsonResponse({ error, message, details }, status);
}

// Looking up a handle must neither start a container nor change its lease.
export async function resolveSandbox(env: BridgeEnv, sandboxId: string): Promise<CloudflareSandbox> {
  return env.Sandbox.getByName(sandboxId);
}

export { buildLeaseSandboxId, buildSentinelPath, isTimeoutError };
