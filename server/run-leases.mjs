export const RUN_LEASE_MS = 12_000;
const DONE_DISPLAY_MS = 2_500;
const HISTORY_MS = 120_000;
const MAX_TRACKED_RUNS = 1024;
const CLOCK_SKEW_MS = 2000;
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const PRIORITY = new Map([['idle', 0], ['done', 1], ['thinking', 2], ['streaming', 3]]);
export const runStatePriority = state => PRIORITY.get(state);

export function createRunLeases() {
  const runs = new Map();

  function prune(now) {
    for (const [key, run] of runs) {
      if (run.retainUntil <= now) runs.delete(key);
    }
  }

  function report(body, now) {
    const { producerId, runId, seq, sentAt, state, tokensTotal, queue = 0 } = body;
    if (typeof producerId !== 'string' || !ID.test(producerId) || typeof runId !== 'string' || !ID.test(runId)
        || !Number.isSafeInteger(seq) || seq < 1 || !Number.isSafeInteger(sentAt)
        || !PRIORITY.has(state) || !Number.isSafeInteger(tokensTotal) || tokensTotal < 0
        || !Number.isFinite(queue) || queue < 0 || queue > 64) {
      return { ok: false, error: 'invalid run snapshot' };
    }
    if (sentAt > now + CLOCK_SKEW_MS) return { ok: false, error: 'run snapshot timestamp is in the future' };
    if (sentAt + RUN_LEASE_MS <= now) return { ok: true, accepted: false };

    prune(now);
    const key = JSON.stringify([producerId, runId]);
    const previous = runs.get(key);
    if (previous && (seq <= previous.seq || previous.terminal)) return { ok: true, accepted: false };
    if (previous && tokensTotal < previous.tokensTotal) return { ok: false, error: 'run token total decreased' };
    if (!previous && runs.size >= MAX_TRACKED_RUNS) return { ok: false, error: 'too many tracked runs', status: 429 };

    const terminal = state === 'done' || state === 'idle';
    const expired = !previous || previous.visibleUntil <= now;
    const visibleUntil = terminal
      ? now + (state === 'done' ? DONE_DISPLAY_MS : 0)
      : Math.min(now, sentAt) + RUN_LEASE_MS;
    const enteredAt = expired || state !== previous.state ? now : previous.enteredAt;
    const delta = tokensTotal - (previous?.tokensTotal ?? 0);
    runs.set(key, {
      seq, state, tokensTotal, queue: Math.round(queue), terminal, visibleUntil, enteredAt,
      retainUntil: now + HISTORY_MS,
    });
    return {
      ok: true,
      accepted: true,
      delta,
      // A full snapshot can restore the cumulative total after daemon restart.
      // Historical tokens must not look like a new throughput burst.
      rateDelta: previous || seq === 1 ? delta : 0,
      changed: expired || state !== previous.state || queue !== previous.queue || delta > 0,
    };
  }

  function view(now) {
    let primary;
    let activeRuns = 0;
    let queue = 0;
    for (const run of runs.values()) {
      if (run.visibleUntil <= now) continue;
      if (!run.terminal) {
        activeRuns++;
        queue += run.queue;
      }
      if (!primary || PRIORITY.get(run.state) > PRIORITY.get(primary.state)
          || (run.state === primary.state && run.enteredAt > primary.enteredAt)) {
        primary = run;
      }
    }
    return { primary, activeRuns, queue };
  }

  return { report, prune, view };
}
