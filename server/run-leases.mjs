import { HUD_STATE, isTerminalState } from '../sdk/protocol.mjs';
import { DONE_DISPLAY_MS } from './state-timing.mjs';

export const RUN_LEASE_MS = 12_000;
const HISTORY_MS = 120_000;
const MAX_TRACKED_RUNS = 1024;
const CLOCK_SKEW_MS = 2000;
const PRIORITY = new Map([
  [HUD_STATE.IDLE, 0], [HUD_STATE.DONE, 1], [HUD_STATE.THINKING, 2], [HUD_STATE.STREAMING, 3],
]);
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
    if (sentAt > now + CLOCK_SKEW_MS) return { ok: false, error: 'run snapshot timestamp is in the future' };
    if (sentAt + RUN_LEASE_MS <= now) return { ok: true, accepted: false };

    prune(now);
    const key = JSON.stringify([producerId, runId]);
    const previous = runs.get(key);
    if (previous && (seq <= previous.seq || previous.terminal)) return { ok: true, accepted: false };
    if (previous && tokensTotal < previous.tokensTotal) return { ok: false, error: 'run token total decreased' };
    if (!previous && runs.size >= MAX_TRACKED_RUNS) return { ok: false, error: 'too many tracked runs', status: 429 };

    const terminal = isTerminalState(state);
    const expired = !previous || previous.visibleUntil <= now;
    const visibleUntil = terminal
      ? now + (state === HUD_STATE.DONE ? DONE_DISPLAY_MS : 0)
      : Math.min(now, sentAt) + RUN_LEASE_MS;
    const enteredAt = expired || state !== previous.state ? now : previous.enteredAt;
    const delta = tokensTotal - (previous?.tokensTotal ?? 0);
    runs.set(key, {
      producerId, seq, state, tokensTotal, queue: Math.round(queue), terminal, visibleUntil, enteredAt, updatedAt: now,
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

  function sources(now) {
    const byProducer = new Map();
    for (const run of runs.values()) {
      if (run.retainUntil <= now) continue;
      let entry = byProducer.get(run.producerId);
      if (!entry) {
        entry = { kind: 'lease', source: run.producerId, state: HUD_STATE.IDLE, activeRuns: 0, lastReportAt: 0 };
        byProducer.set(run.producerId, entry);
      }
      entry.lastReportAt = Math.max(entry.lastReportAt, run.updatedAt);
      if (run.visibleUntil <= now) continue;
      if (!run.terminal) entry.activeRuns++;
      if (runStatePriority(run.state) > runStatePriority(entry.state)) entry.state = run.state;
    }
    return [...byProducer.values()];
  }

  return { report, prune, view, sources };
}
