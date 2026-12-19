import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createBridge } from '../bridge.js';
import { decodeDshEvent, DshContractError } from '../events.js';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/agent-events.json', import.meta.url), 'utf8'));

test('supported DSH event fixtures decode into the bridge contract', () => {
  for (const { name, payload, expected } of fixtures.supported) {
    assert.deepEqual(decodeDshEvent(name, payload), expected);
  }
});

test('changed discriminants and field shapes are rejected without state updates or warning floods', () => {
  const warnings = [];
  const calls = [];
  const bridge = createBridge({
    hud: { state: value => calls.push(value), tokens: count => calls.push(count), done: () => calls.push('done') },
    onContractMismatch: (event, reason) => warnings.push({ event, reason }),
  });
  for (const { name, payload } of fixtures.drift) {
    assert.throws(() => decodeDshEvent(name, payload), DshContractError);
    assert.doesNotThrow(() => bridge.handle(name, payload));
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(warnings.map(item => item.event), ['agent/status', 'agent/assistant-stream']);
  for (const { name, payload } of fixtures.supported) bridge.handle(name, payload);
  assert.deepEqual(calls, ['thinking', 'streaming', 1, 'done']);
  bridge.close();
});
