import assert from 'node:assert/strict';
import test from 'node:test';
import { createRunLeases, RUN_LEASE_MS } from './run-leases.mjs';

const start = 100_000;
const sample = (overrides = {}) => ({
  producerId: 'profile-a', runId: 'run-a', seq: 1, sentAt: start,
  state: 'thinking', tokensTotal: 0, queue: 0, ...overrides,
});

test('cumulative reports repair a dropped increment and deduplicate reordered snapshots', () => {
  const store = createRunLeases();
  assert.equal(store.report(sample(), start).accepted, true);
  const latest = sample({ seq: 3, state: 'streaming', tokensTotal: 7 });
  assert.equal(store.report(latest, start + 20).delta, 7);
  assert.equal(store.report(latest, start + 21).accepted, false);
  assert.equal(store.report(sample({ seq: 2, tokensTotal: 2 }), start + 22).accepted, false);
  assert.equal(store.report(sample({ seq: 4, tokensTotal: 6 }), start + 23).ok, false);
  assert.equal(store.view(start + 23).primary.state, 'streaming');
});

test('fresh renewal extends a streaming lease but replay cannot keep it alive', () => {
  const store = createRunLeases();
  store.report(sample({ state: 'streaming' }), start);
  const renewal = sample({ seq: 2, state: 'streaming', sentAt: start + 3000 });
  assert.equal(store.report(renewal, start + 3000).accepted, true);
  assert.equal(store.report(renewal, start + 6000).accepted, false);
  assert.equal(store.view(start + RUN_LEASE_MS).activeRuns, 1);
  assert.equal(store.view(start + RUN_LEASE_MS + 3000).activeRuns, 0);
  assert.deepEqual(store.sources(start + RUN_LEASE_MS + 3000), [{
    kind: 'lease', source: 'profile-a', state: 'idle', activeRuns: 0, lastReportAt: start + 3000,
  }]);
  assert.equal(store.report(renewal, start + RUN_LEASE_MS + 3001).accepted, false);
});

test('separate profiles and runs aggregate without overriding one another', () => {
  const store = createRunLeases();
  store.report(sample({ state: 'streaming', queue: 3 }), start);
  store.report(sample({ producerId: 'profile-b', queue: 5 }), start);
  store.report(sample({ runId: 'second-run', queue: 2 }), start);
  assert.equal(store.view(start).activeRuns, 3);
  assert.equal(store.view(start).queue, 10);
  assert.equal(store.view(start).primary.state, 'streaming');
  store.report(sample({ seq: 2, state: 'done' }), start + 10);
  assert.equal(store.view(start + 10).primary.state, 'thinking');
  assert.equal(store.view(start + 10).activeRuns, 2);
  assert.equal(store.report(sample({ seq: 3, state: 'streaming' }), start + 11).accepted, false);
});

test('explicit state wins over token counts, including after daemon restart', () => {
  const restarted = createRunLeases();
  const recovered = sample({ seq: 20, state: 'thinking', tokensTotal: 900 });
  const result = restarted.report(recovered, start);
  assert.equal(result.delta, 900);
  assert.equal(result.rateDelta, 0);
  assert.equal(restarted.view(start).primary.state, 'thinking');
  const done = { ...recovered, seq: 21, state: 'done', tokensTotal: 905 };
  assert.equal(restarted.report(done, start + 40).delta, 5);
  assert.equal(restarted.view(start + 40).activeRuns, 0);
  assert.equal(restarted.view(start + 40).primary.state, 'done');
  assert.equal(restarted.view(start + 2540).primary, undefined);
});
