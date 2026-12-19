export const flushTasks = () => new Promise(resolve => setImmediate(resolve));

export function createFakeScheduler(start = 100_000) {
  let now = start;
  let nextId = 0;
  const timers = new Map();

  function schedule(callback, ms, interval = 0) {
    const id = nextId++;
    timers.set(id, { callback, at: now + ms, interval });
    return id;
  }

  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      let next;
      for (const [id, timer] of timers) {
        if (timer.at <= end && (!next || timer.at < next[1].at)) next = [id, timer];
      }
      if (!next) break;
      const [id, timer] = next;
      now = timer.at;
      if (timer.interval) timer.at += timer.interval;
      else timers.delete(id);
      timer.callback();
      await flushTasks();
    }
    now = end;
    await flushTasks();
  }

  return {
    now: () => now,
    setTimeout: schedule,
    clearTimeout: id => timers.delete(id),
    setInterval: (callback, ms) => schedule(callback, ms, ms),
    clearInterval: id => timers.delete(id),
    advance,
    pendingTimers: () => timers.size,
  };
}
