import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyTimeout } from './state-timing.mjs';

const started = 1000;

test('legacy done and thinking remain visible until their timeout boundary', () => {
  const done = { state: 'done', doneAt: started };
  const thinking = { state: 'thinking', lastActivity: started, stalled: false };
  assert.equal(legacyTimeout(done, started + 2500), null);
  assert.equal(legacyTimeout(done, started + 2501), 'done-idle');
  assert.equal(legacyTimeout(thinking, started + 10_000), null);
  assert.equal(legacyTimeout(thinking, started + 10_001), 'thinking-idle');
});

test('legacy streaming measures stall and idle from its last token', () => {
  const streaming = { state: 'streaming', enteredAt: started - 2000, lastTokenAt: started, stalled: false };
  assert.equal(legacyTimeout(streaming, started + 5000), null);
  assert.equal(legacyTimeout(streaming, started + 5001), 'stall');
  const stalled = { ...streaming, stalled: true };
  assert.equal(legacyTimeout(stalled, started + 30_000), null);
  assert.equal(legacyTimeout(stalled, started + 30_001), 'stream-idle');
  assert.equal(legacyTimeout(streaming, started + 30_001), 'stream-idle');
});
