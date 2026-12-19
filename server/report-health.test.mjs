import assert from 'node:assert/strict';
import test from 'node:test';
import { createReportHealth } from './report-health.mjs';

test('report buckets expire and legacy sources only retain valid labels and states', () => {
  const health = createReportHealth();
  health.record(1000, 'accepted', { source: 'fake', state: 'thinking', extra: 'private' });
  health.record(1500, 'ignored');
  health.record(2000, 'rejected');
  assert.deepEqual(health.snapshot(2000), {
    windowMs: 60_000, received: 3, accepted: 1, ignored: 1, rejected: 1,
    legacySources: [{ kind: 'legacy', source: 'fake', lastReportAt: 1000, lastReportedState: 'thinking' }],
  });
  assert.equal(health.snapshot(61_000).received, 1);
  assert.equal(health.snapshot(62_000).received, 0);
  assert.deepEqual(health.snapshot(62_000).legacySources, []);
  health.record(63_000, 'accepted', { source: 'not a label', state: 'idle' });
  assert.equal(health.snapshot(63_000).legacySources[0].source, null);
});
