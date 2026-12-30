import { DurableObject } from "cloudflare:workers";
import { Files } from "@cloudflare/sandbox";
import { executeInContainer, type ContainerCommand } from "./exec.js";
import { SessionQueue } from "./sessions.js";
import type { BridgeEnv, BridgeLeaseConfig } from "./sandboxes.js";

const MAX_IDLE_MS = 6 * 60 * 60 * 1000;

function inactivityMs({ keepAlive, sleepAfter }: BridgeLeaseConfig): number {
  if (keepAlive) return MAX_IDLE_MS;
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(sleepAfter);
  const units: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000 };
  const ms = match ? Number(match[1]) * units[match[2]] : 0;
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > MAX_IDLE_MS) {
    throw new Error("sleepAfter must be a duration between 1ms and 6h.");
  }
  return ms;
}

export class Sandbox extends DurableObject<BridgeEnv> {
  private readonly container: Container;
  private readonly sessions = new SessionQueue();

  constructor(ctx: DurableObjectState, env: BridgeEnv) {
    super(ctx, env);
    if (!ctx.container) throw new Error("Sandbox container binding is missing.");
    this.container = ctx.container;
    // Cloudflare drops the inactivity timeout when the Durable Object restarts.
    if (this.container.running) {
      void ctx.blockConcurrencyWhile(async () => {
        const lease = await ctx.storage.get<BridgeLeaseConfig>("lease");
        if (lease) await this.container.setInactivityTimeout(inactivityMs(lease));
      });
    }
  }

  async isRunning() {
    return this.container.running;
  }

  async configureLease(lease: BridgeLeaseConfig, resume = false) {
    const timeout = inactivityMs(lease);
    if (!this.container.running) {
      if (resume) throw new Error("Sandbox stopped during resume.");
      this.container.start({
        image: this.container.images.sandbox,
        instance: "standard-2",
        enableInternet: true,
      });
    }
    await this.container.setInactivityTimeout(timeout);
    await this.ctx.storage.put("lease", lease);
    if (lease.keepAlive) await this.ctx.storage.setAlarm(Date.now() + MAX_IDLE_MS / 2);
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    const lease = await this.ctx.storage.get<BridgeLeaseConfig>("lease");
    if (!this.container.running || !lease?.keepAlive) return;
    await this.container.setInactivityTimeout(MAX_IDLE_MS);
    await this.ctx.storage.setAlarm(Date.now() + MAX_IDLE_MS / 2);
  }

  async exec(command: ContainerCommand) {
    return this.sessions.run(command.sessionId, async () => {
      if (!this.container.running) throw new Error("Sandbox is no longer running.");
      const result = await executeInContainer(this.container, new Files(this.container), command);
      if (result.timedOut && !command.sessionId) await this.destroy();
      return result;
    });
  }

  async destroy() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.delete("lease");
    if (this.container.running) await this.container.destroy();
  }
}
