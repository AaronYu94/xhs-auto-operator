/** Keep account reads independent while bounding simultaneous browser work. */
export function createInboxScheduler(options: {
  list: () => string[];
  poll: (accountId: string) => Promise<void>;
  now: () => number;
  intervalMs: number;
  onError: (accountId: string) => void;
  concurrency?: number;
}): { tick: () => void; close: () => Promise<void> } {
  const last = new Map<string, number>();
  const running = new Map<string, Promise<void>>();
  let closed = false;
  const tick = (): void => {
    if (closed) return;
    let accounts: Set<string>;
    try { accounts = new Set(options.list()); } catch { options.onError(''); return; }
    const now = options.now();
    for (const id of last.keys()) if (!accounts.has(id) && !running.has(id)) last.delete(id);
    const due = [...accounts]
      .filter(id => !running.has(id) && now - (last.get(id) ?? -Infinity) >= options.intervalMs)
      .sort((a, b) => (last.get(a) ?? -Infinity) - (last.get(b) ?? -Infinity) || a.localeCompare(b));
    for (const id of due.slice(0, Math.max(0, (options.concurrency ?? 2) - running.size))) {
      last.set(id, now);
      const work = Promise.resolve().then(() => options.poll(id)).catch(() => options.onError(id))
        .finally(() => { running.delete(id); tick(); });
      running.set(id, work);
    }
  };
  return { tick, async close() { closed = true; await Promise.allSettled(running.values()); } };
}
