import { afterEach, describe, expect, it, vi } from "vitest";
import { Sandbox } from "./sandbox.js";
import { SessionQueue } from "./sessions.js";

vi.mock("@cloudflare/sandbox", () => ({ Files: class {} }));
vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(protected ctx: DurableObjectState) {}
  },
  WorkerEntrypoint: class {},
}));

function fixture(running = false) {
  const container = {
    running,
    images: { sandbox: "image:v2" },
    start: vi.fn(() => { container.running = true; }),
    destroy: vi.fn(async () => { container.running = false; }),
    setInactivityTimeout: vi.fn().mockResolvedValue(undefined),
    exec: vi.fn(),
  };
  const storage = {
    get: vi.fn().mockResolvedValue({ keepAlive: true, sleepAfter: "1h" }),
    put: vi.fn(),
    delete: vi.fn(),
    setAlarm: vi.fn(),
    deleteAlarm: vi.fn(),
  };
  const blockConcurrencyWhile = vi.fn((task: () => Promise<void>) => task());
  const ctx = { container, storage, blockConcurrencyWhile };
  const sandbox = new Sandbox(ctx as never, { Sandbox: {} as never });
  return { sandbox, container, storage, blockConcurrencyWhile };
}

afterEach(() => { vi.useRealTimers(); });

describe("Sandbox Durable Object", () => {
  it("starts the configured image once, restores leases after restart, and cancels alarms on release", async () => {
    const { sandbox, container, storage } = fixture();
    await sandbox.configureLease({ keepAlive: false, sleepAfter: "10m" });
    expect(container.start).toHaveBeenCalledWith({ image: "image:v2", instance: "standard-2", enableInternet: true });
    expect(container.setInactivityTimeout).toHaveBeenCalledWith(600_000);
    await sandbox.configureLease({ keepAlive: true, sleepAfter: "1h" }, true);
    expect(container.start).toHaveBeenCalledTimes(1);
    expect(storage.setAlarm).toHaveBeenCalledTimes(1);
    await sandbox.alarm();
    expect(storage.setAlarm).toHaveBeenCalledTimes(2);
    await sandbox.destroy();
    expect(storage.delete).toHaveBeenCalledWith("lease");
    expect(storage.deleteAlarm).toHaveBeenCalledTimes(2);
    expect(container.destroy).toHaveBeenCalledOnce();
    await sandbox.alarm();
    expect(storage.setAlarm).toHaveBeenCalledTimes(2);

    const restarted = fixture(true);
    await restarted.blockConcurrencyWhile.mock.results[0].value;
    expect(restarted.container.setInactivityTimeout).toHaveBeenCalledWith(6 * 3_600_000);
    expect(restarted.container.start).not.toHaveBeenCalled();
  });

  it("doesn't create a container on resume, exec, or invalid input", async () => {
    const { sandbox, container } = fixture();
    await expect(sandbox.configureLease({ keepAlive: false, sleepAfter: "1h" }, true)).rejects.toThrow("stopped");
    await expect(sandbox.exec({ command: "pwd", args: [], timeoutMs: 1_000 })).rejects.toThrow("no longer running");
    await expect(sandbox.configureLease({ keepAlive: false, sleepAfter: "7h" })).rejects.toThrow("sleepAfter");
    expect(container.start).not.toHaveBeenCalled();
  });

  it.each(["named", undefined])("cleans up a timeout for session %s", async (sessionId) => {
    vi.useFakeTimers();
    const { sandbox, container } = fixture(true);
    container.exec.mockImplementation(async () => {
      vi.advanceTimersByTime(5_100);
      return { stdout: null, stderr: null, exitCode: Promise.resolve(124) };
    });
    const result = await sandbox.exec({ command: "sleep", args: ["20"], sessionId, timeoutMs: 5_000 });
    expect(result).toMatchObject({ timedOut: true, exitCode: null });
    expect(container.destroy).toHaveBeenCalledTimes(sessionId ? 0 : 1);
  });

  it("serializes a named session, allows other sessions, and recovers after a failure", async () => {
    const queue = new SessionQueue();
    let rejectGate!: (err: Error) => void;
    const gate = new Promise<void>((_, reject) => { rejectGate = reject; });
    const first = queue.run("one", () => gate);
    const next = vi.fn().mockResolvedValue("ok");
    const second = queue.run("one", next);
    expect(await queue.run("other", async () => "parallel")).toBe("parallel");
    expect(next).not.toHaveBeenCalled();
    rejectGate(new Error("first failed"));
    await expect(first).rejects.toThrow("first failed");
    await expect(second).resolves.toEqual("ok");
  });
});
