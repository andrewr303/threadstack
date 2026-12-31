export type SessionStrategy = "named" | "default";

// SDK 1.x runs a fresh process per command. Serialize commands that share a
// session, while allowing bridge control traffic on a different session to run.
export class SessionQueue {
  private readonly pending = new Map<string, Promise<void>>();

  async run<T>(sessionId: string | undefined, task: () => Promise<T>): Promise<T> {
    if (!sessionId) return task();
    const previous = this.pending.get(sessionId);
    const result = (previous ?? Promise.resolve()).then(task);
    const finished = result.then(() => undefined, () => undefined);
    this.pending.set(sessionId, finished);
    try {
      return await result;
    } finally {
      if (this.pending.get(sessionId) === finished) this.pending.delete(sessionId);
    }
  }
}
