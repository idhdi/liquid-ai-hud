import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createBridge } from '../bridge.js';

function createFakeHud({ failSync = false, failAsync = false } = {}) {
  const calls = [];
  const record = (entry) => {
    calls.push(entry);
    if (failSync) throw new Error('hud failed');
    if (failAsync) return Promise.reject(new Error('hud failed'));
    return Promise.resolve();
  };
  const hud = {
    state(value) {
      return record(['state', value]);
    },
    tokens(count) {
      return record(['tokens', count]);
    },
    done() {
      return record(['done']);
    },
    close() {
      return record(['close']);
    },
  };
  return { hud, calls };
}

const AGENT = { id: 'agent-1' };

function status(status, agent = AGENT) {
  return { agent, status };
}

function frame(type, extra = {}, agent = AGENT) {
  return { agent, frame: { type, ...extra } };
}

function chunk(chunkValue, agent = AGENT) {
  return {
    agent,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: 0, chunk: chunkValue },
  };
}

test('maps one run to thinking, streaming tokens and done', async () => {
  const { hud, calls } = createFakeHud();
  const bridge = createBridge({ hud, endSettleMs: 5 });

  bridge.handle('agent/status', status('running'));
  bridge.handle('agent/assistant-stream', frame('start', { attemptId: 'a1', revision: 0, turn: 1, step: 1 }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'reasoning-delta', index: 0, text: 'plan' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'hello world' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcde' }));
  bridge.handle('agent/assistant-stream', frame('end', {
    attemptId: 'a1', revision: 0, index: 2, outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 },
  }));
  await delay(20);
  bridge.handle('agent/status', status('idle'));

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['tokens', 2],
    ['state', 'streaming'],
    ['tokens', 2],
    ['state', 'thinking'],
    ['done'],
  ]);
  bridge.close();
});

test('estimates wide characters as one token and carries remainders', () => {
  const { hud, calls } = createFakeHud();
  const bridge = createBridge({ hud });

  bridge.handle('agent/status', status('running'));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: '你' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'a' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'bcd' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'tool-call-delta', index: 1, id: 'call-1', argumentsDelta: '{"x":1}' }));

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['tokens', 1],
    ['state', 'streaming'],
    ['tokens', 1],
    ['tokens', 1],
  ]);
  bridge.close();
});

test('aggregates several agents and emits one done pulse after the last one stops', () => {
  const { hud, calls } = createFakeHud();
  const bridge = createBridge({ hud });
  const a = { id: 'agent-a' };
  const b = { id: 'agent-b' };

  bridge.handle('agent/status', status('running', a));
  bridge.handle('agent/status', status('running', b));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'hello world' }, a));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }, b));
  bridge.handle('agent/status', status('idle', a));
  bridge.handle('agent/status', status('idle', a));
  assert.deepEqual(calls.filter(([method]) => method === 'done'), []);

  bridge.handle('agent/status', status('idle', b));
  bridge.handle('agent/status', status('idle', b));

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['tokens', 2],
    ['state', 'streaming'],
    ['tokens', 1],
    ['done'],
  ]);
  bridge.close();
});

test('error settles streaming to thinking; dispose ends the run', async () => {
  const { hud, calls } = createFakeHud();
  const bridge = createBridge({ hud, endSettleMs: 5 });
  const a = { id: 'agent-a' };
  const b = { id: 'agent-b' };

  bridge.handle('agent/status', status('running', a));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }, a));
  bridge.handle('agent/error', { agent: a, turn: 1, step: 1, error: new Error('boom') });
  await delay(20);
  assert.deepEqual(calls.slice(-1), [['state', 'thinking']]);

  bridge.handle('agent/status', status('idle', a));
  assert.deepEqual(calls.slice(-1), [['done']]);

  bridge.handle('agent/status', status('running', b));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }, b));
  bridge.handle('agent/disposed', { agent: b });
  assert.deepEqual(calls.slice(-1), [['done']]);
  bridge.close();
});

test('real DSH stream error ordering finishes directly from streaming with one done', () => {
  const { hud, calls } = createFakeHud();
  // DSH 0.3.0-rc.1 closes the assistant attempt (finish/end) before it emits
  // agent/error, then immediately reports idle and later disposed. The HUD must
  // keep the partial token count and finish with one done pulse, without a
  // phantom thinking phase between streaming and done.
  const bridge = createBridge({ hud, endSettleMs: 5 });
  const a = { id: 'agent-a' };
  bridge.handle('agent/status', status('running', a));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }, a));
  bridge.handle('agent/assistant-stream', frame('end', {
    attemptId: 'a1', revision: 0, index: 1, outcome: { kind: 'abandoned' },
  }, a));
  bridge.handle('agent/error', { agent: a, turn: 1, step: 1, error: new Error('mid-stream provider error') });
  bridge.handle('agent/status', status('idle', a));
  bridge.handle('agent/disposed', { agent: a });

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['tokens', 1],
    ['state', 'streaming'],
    ['done'],
  ]);
  bridge.close();
});

test('ignores malformed payloads and telemetry failures', async () => {
  const { hud, calls } = createFakeHud({ failSync: true });
  const bridge = createBridge({ hud });

  assert.doesNotThrow(() => {
    bridge.handle('agent/status', null);
    bridge.handle('agent/status', {});
    bridge.handle('agent/status', { agent: {}, status: 'running' });
    bridge.handle('agent/assistant-stream', { agent: AGENT, frame: null });
    bridge.handle('agent/assistant-stream', { agent: AGENT, frame: { type: 'chunk', chunk: { type: 'text-delta', text: 'abcd' } } });
    bridge.handle('agent/status', status('running'));
    bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }));
    bridge.handle('agent/status', status('idle'));
    bridge.handle('agent/error', null);
    bridge.handle('agent/disposed', null);
  });
  assert.ok(calls.length > 0);
  bridge.close();

  const rejecting = createFakeHud({ failAsync: true });
  const asyncBridge = createBridge({ hud: rejecting.hud });
  asyncBridge.handle('agent/status', status('running'));
  asyncBridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }));
  asyncBridge.handle('agent/status', status('idle'));
  asyncBridge.close();
  await delay(20);
  assert.ok(rejecting.calls.some(([method]) => method === 'close'));
});

test('close clears an active HUD state, cancels pending settle and ignores later events', async () => {
  const idle = createFakeHud();
  const idleBridge = createBridge({ hud: idle.hud });
  idleBridge.close();
  assert.deepEqual(idle.calls, [['close']]);

  const { hud, calls } = createFakeHud();
  const bridge = createBridge({ hud, endSettleMs: 20, heartbeatMs: 10 });
  bridge.handle('agent/status', status('running'));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }));
  bridge.handle('agent/assistant-stream', frame('end', {
    attemptId: 'a1', revision: 0, index: 1, outcome: { kind: 'abandoned' },
  }));
  bridge.close();
  bridge.close();
  const frozen = JSON.stringify(calls);
  bridge.handle('agent/status', status('running'));
  bridge.handle('agent/status', status('idle'));
  await delay(40);

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['tokens', 1],
    ['state', 'streaming'],
    ['state', 'idle'],
    ['close'],
  ]);
  assert.equal(JSON.stringify(calls), frozen);
});

test('reports thinking periodically while busy and stops during streaming or after done', async () => {
  const { hud, calls } = createFakeHud();
  const bridge = createBridge({ hud, heartbeatMs: 15 });
  bridge.handle('agent/status', status('running'));
  await delay(80);
  const beats = calls.filter(([method, value]) => method === 'state' && value === 'thinking');
  assert.ok(beats.length >= 2, 'expected repeated thinking heartbeats, got ' + beats.length);

  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }));
  const atStreaming = calls.length;
  await delay(60);
  assert.equal(
    calls.slice(atStreaming).filter(([method, value]) => method === 'state' && value === 'thinking').length,
    0,
    'no thinking heartbeat while streaming',
  );

  bridge.handle('agent/status', status('idle'));
  const atDone = calls.length;
  await delay(60);
  assert.equal(calls.length, atDone, 'no heartbeat after the run stopped');
  bridge.close();
});
