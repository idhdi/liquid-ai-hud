import assert from 'node:assert/strict';
import { createFakeScheduler, flushTasks } from '../../test-support/fake-scheduler.mjs';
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
  const scheduler = createFakeScheduler();
  const bridge = createBridge({ hud, scheduler });

  bridge.handle('agent/status', status('running'));
  bridge.handle('agent/assistant-stream', frame('start', { attemptId: 'a1', revision: 0, turn: 1, step: 1 }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'reasoning-delta', index: 0, text: 'plan' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'hello world' }));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcde' }));
  bridge.handle('agent/assistant-stream', frame('end', {
    attemptId: 'a1', revision: 0, index: 2, outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 },
  }));
  await scheduler.advance(299);
  assert.deepEqual(calls.at(-1), ['tokens', 2]);
  await scheduler.advance(1);
  bridge.handle('agent/status', status('idle'));

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['state', 'streaming'],
    ['tokens', 2],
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
    ['state', 'streaming'],
    ['tokens', 1],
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
    ['state', 'streaming'],
    ['tokens', 2],
    ['tokens', 1],
    ['done'],
  ]);
  bridge.close();
});

test('error settles streaming to thinking; dispose ends the run', async () => {
  const { hud, calls } = createFakeHud();
  const scheduler = createFakeScheduler();
  const bridge = createBridge({ hud, scheduler });
  const a = { id: 'agent-a' };
  const b = { id: 'agent-b' };

  bridge.handle('agent/status', status('running', a));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }, a));
  bridge.handle('agent/error', { agent: a, turn: 1, step: 1, error: new Error('boom') });
  await scheduler.advance(300);
  assert.deepEqual(calls.slice(-1), [['state', 'thinking']]);

  bridge.handle('agent/status', status('idle', a));
  assert.deepEqual(calls.slice(-1), [['done']]);

  bridge.handle('agent/status', status('running', b));
  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }, b));
  bridge.handle('agent/disposed', { agent: b });
  assert.deepEqual(calls.slice(-1), [['done']]);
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
  await flushTasks();
  assert.ok(rejecting.calls.some(([method]) => method === 'close'));
});

test('close clears an active HUD state, cancels pending settle and ignores later events', async () => {
  const idle = createFakeHud();
  const idleBridge = createBridge({ hud: idle.hud });
  idleBridge.close();
  assert.deepEqual(idle.calls, [['close']]);

  const { hud, calls } = createFakeHud();
  const scheduler = createFakeScheduler();
  const bridge = createBridge({ hud, scheduler });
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
  await scheduler.advance(300);
  assert.equal(scheduler.pendingTimers(), 0);

  assert.deepEqual(calls, [
    ['state', 'thinking'],
    ['state', 'streaming'],
    ['tokens', 1],
    ['state', 'idle'],
    ['close'],
  ]);
  assert.equal(JSON.stringify(calls), frozen);
});

test('reports only state changes and leaves lease renewal to the SDK', async () => {
  const { hud, calls } = createFakeHud();
  const scheduler = createFakeScheduler();
  const bridge = createBridge({ hud, scheduler });
  bridge.handle('agent/status', status('running'));
  await scheduler.advance(15_000);
  assert.deepEqual(calls, [['state', 'thinking']]);

  bridge.handle('agent/assistant-stream', chunk({ type: 'text-delta', index: 0, text: 'abcd' }));
  const atStreaming = calls.length;
  await scheduler.advance(15_000);
  assert.equal(
    calls.slice(atStreaming).filter(([method, value]) => method === 'state' && value === 'thinking').length,
    0,
    'no thinking heartbeat while streaming',
  );

  bridge.handle('agent/status', status('idle'));
  const atDone = calls.length;
  await scheduler.advance(15_000);
  assert.equal(calls.length, atDone, 'no heartbeat after the run stopped');
  bridge.close();
});
