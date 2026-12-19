import { isHudState, isReportId } from '../sdk/protocol.mjs';

const BUCKETS = 60;
const WINDOW_MS = BUCKETS * 1000;
const MAX_LEGACY_SOURCES = 64;

export function createReportHealth() {
  const buckets = [];
  const legacy = new Map();

  function record(now, outcome, legacyReport) {
    const second = Math.floor(now / 1000);
    const slot = second % BUCKETS;
    if (buckets[slot]?.second !== second) {
      buckets[slot] = { second, accepted: 0, ignored: 0, rejected: 0 };
    }
    buckets[slot][outcome]++;
    if (!legacyReport || outcome !== 'accepted') return;

    const source = isReportId(legacyReport.source) ? legacyReport.source : null;
    const previous = legacy.get(source);
    legacy.delete(source);
    legacy.set(source, {
      kind: 'legacy', source, lastReportAt: now,
      lastReportedState: isHudState(legacyReport.state) ? legacyReport.state : previous?.lastReportedState ?? null,
    });
    if (legacy.size > MAX_LEGACY_SOURCES) legacy.delete(legacy.keys().next().value);
  }

  function snapshot(now) {
    const second = Math.floor(now / 1000);
    const counters = { accepted: 0, ignored: 0, rejected: 0 };
    for (const entry of buckets) {
      if (entry && entry.second <= second && entry.second > second - BUCKETS) {
        counters.accepted += entry.accepted;
        counters.ignored += entry.ignored;
        counters.rejected += entry.rejected;
      }
    }
    return {
      windowMs: WINDOW_MS,
      received: counters.accepted + counters.ignored + counters.rejected,
      ...counters,
      legacySources: [...legacy.values()].filter(entry => entry.lastReportAt > now - WINDOW_MS),
    };
  }

  return { record, snapshot };
}
