import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleBridgeRequest } from "./routes.js";
import { resolveSandbox } from "./sandboxes.js";

vi.mock("./sandboxes.js", async () => {
  const actual = await vi.importActual<typeof import("./sandboxes.js")>("./sandboxes.js");
  return {
    ...actual,
    resolveSandbox: vi.fn(),
  };
});

function bridgeRequest(pathname: string, body: unknown): Request {
  return new Request(`https://bridge.example.test${pathname}`, {
    method: "POST",
    headers: {
      Authorization: "Bearer secret-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("bridge routes", () => {
  beforeEach(() => {
    vi.mocked(resolveSandbox).mockReset();
  });

  it("writes lease sentinels through the named-session exec target", async () => {
    const sessionExec = vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
    const sandbox = {
      exec: sessionExec,
      writeFile: vi.fn(),
      configureLease: vi.fn().mockResolvedValue(undefined),
      isRunning: vi.fn().mockResolvedValue(true),
    };
    vi.mocked(resolveSandbox).mockResolvedValue(sandbox as never);

    const response = await handleBridgeRequest(
      bridgeRequest("/api/paperclip-sandbox/v1/leases/acquire", {
        environmentId: "env-1",
        runId: "run-1",
        requestedCwd: "/workspace/paperclip",
        sessionStrategy: "named",
        sessionId: "paperclip",
      }),
      { BRIDGE_AUTH_TOKEN: "secret-token", Sandbox: {} as never },
    );

    expect(response.status).toBe(200);
    // Sentinel write must NOT use sandbox.writeFile (sandbox-level race);
    // it goes through the same session as the mkdir.
    expect(sandbox.writeFile).not.toHaveBeenCalled();

    expect(sandbox.configureLease).toHaveBeenCalledWith({ keepAlive: false, sleepAfter: "10m" });
    expect(sessionExec).toHaveBeenCalledTimes(2);
    for (const [command] of sessionExec.mock.calls) {
      expect(command).toMatchObject({ sessionId: "paperclip", cwd: "/", timeoutMs: expect.any(Number) });
    }
    expect(sessionExec.mock.calls[0]?.[0]).toMatchObject({ command: "mkdir", args: ["-p", "/workspace/paperclip"] });
    expect(sessionExec.mock.calls[1]?.[0].args[1]).toContain("/workspace/paperclip/.paperclip-lease.json");
  });

  it("checks lease sentinels through the named-session exec target on resume", async () => {
    const sessionExec = vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
    const sandbox = {
      exec: sessionExec,
      readFile: vi.fn(),
      writeFile: vi.fn(),
      configureLease: vi.fn().mockResolvedValue(undefined),
      isRunning: vi.fn().mockResolvedValue(true),
    };
    vi.mocked(resolveSandbox).mockResolvedValue(sandbox as never);

    const response = await handleBridgeRequest(
      bridgeRequest("/api/paperclip-sandbox/v1/leases/resume", {
        providerLeaseId: "pc-run-1-abcd1234",
        requestedCwd: "/workspace/paperclip",
        sessionStrategy: "named",
        sessionId: "paperclip",
      }),
      { BRIDGE_AUTH_TOKEN: "secret-token", Sandbox: {} as never },
    );

    expect(response.status).toBe(200);
    expect(sandbox.readFile).not.toHaveBeenCalled();
    expect(sessionExec.mock.calls[0]?.[0]).toMatchObject({
      command: "sh", cwd: "/", sessionId: "paperclip", timeoutMs: expect.any(Number),
    });
    expect(sessionExec.mock.calls[0]?.[0].args[1]).toContain("test -s");
    expect(sessionExec.mock.calls[0]?.[0].args[1]).toContain("/workspace/paperclip/.paperclip-lease.json");
    expect(sandbox.configureLease).toHaveBeenCalledWith({ keepAlive: false, sleepAfter: "10m" }, true);
  });

  it("returns a conflict for a lost container without starting another one", async () => {
    const sandbox = {
      isRunning: vi.fn().mockResolvedValue(false),
      configureLease: vi.fn(),
      exec: vi.fn(),
    };
    vi.mocked(resolveSandbox).mockResolvedValue(sandbox as never);
    const response = await handleBridgeRequest(
      bridgeRequest("/api/paperclip-sandbox/v1/leases/resume", { providerLeaseId: "stale" }),
      { BRIDGE_AUTH_TOKEN: "secret-token", Sandbox: {} as never },
    );
    expect(response.status).toBe(409);
    expect(sandbox.configureLease).not.toHaveBeenCalled();
    expect(sandbox.exec).not.toHaveBeenCalled();
  });

  it("streams exec stdout and completion metadata when requested", async () => {
    const sessionExec = vi.fn().mockImplementation(async (options) => {
      await options?.onOutput?.("stdout", "hello\n");
      return { exitCode: 0, stdout: "hello\n", stderr: "" };
    });
    const sandbox = {
      exec: sessionExec,
      writeFile: vi.fn(),
      configureLease: vi.fn().mockResolvedValue(undefined),
      isRunning: vi.fn().mockResolvedValue(true),
    };
    vi.mocked(resolveSandbox).mockResolvedValue(sandbox as never);

    const response = await handleBridgeRequest(
      bridgeRequest("/api/paperclip-sandbox/v1/exec", {
        providerLeaseId: "pc-run-1-abcd1234",
        command: "echo",
        args: ["hello"],
        sessionStrategy: "named",
        sessionId: "paperclip",
        streamOutput: true,
      }),
      { BRIDGE_AUTH_TOKEN: "secret-token", Sandbox: {} as never },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    const body = await response.text();
    expect(body).toContain("event: stdout");
    expect(body).toContain("event: complete");
  });
});
