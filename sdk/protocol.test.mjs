import assert from 'node:assert/strict';
import test from 'node:test';
import { HUD_STATE, isQueue, isTokenIncrement, MAX_QUEUE, MAX_TOKEN_INCREMENT, validateReport } from './protocol.mjs';

test('legacy reports preserve optional fields and inclusive counter bounds', () => {
  assert.deepEqual(validateReport({}), { ok: true, kind: 'legacy' });
  assert.deepEqual(validateReport({ state: null, tokens: null }), { ok: true, kind: 'legacy' });
  assert.equal(validateReport({ state: HUD_STATE.STREAMING, tokens: MAX_TOKEN_INCREMENT, queue: MAX_QUEUE }).ok, true);
  assert.equal(isTokenIncrement(MAX_TOKEN_INCREMENT + 1), false);
  assert.equal(isQueue(MAX_QUEUE + 1), false);
  assert.equal(validateReport({ state: 'busy' }).ok, false);
  assert.equal(validateReport([]).error, 'body must be a JSON object');
});

test('run snapshots require both IDs, sequence, timestamp, state and cumulative tokens', () => {
  const run = {
    producerId: 'profile-a', runId: 'run-a', seq: 1, sentAt: 100,
    state: HUD_STATE.THINKING, tokensTotal: MAX_TOKEN_INCREMENT + 1,
  };
  assert.deepEqual(validateReport(run), { ok: true, kind: 'run' });
  for (const field of Object.keys(run)) {
    const incomplete = { ...run };
    delete incomplete[field];
    assert.equal(validateReport(incomplete).ok, false, field);
  }
  assert.equal(validateReport({ ...run, seq: 0 }).ok, false);
  assert.equal(validateReport({ ...run, tokensTotal: 1.5 }).ok, false);
  assert.equal(validateReport({ ...run, queue: null }).ok, false);
});
