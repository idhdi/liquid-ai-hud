import assert from 'node:assert/strict';
import { createFakeScheduler, flushTasks } from '../../test-support/fake-scheduler.mjs';
import test from 'node:test';
import { apply } from '../index.js';
import { createFakeCtx } from '../tools/fake-ctx.mjs';

const EVENTS = ['agent/status', 'agent/assistant-stream', 'agent/error', 'agent/disposed'];
const AGENT = { id: 'apply-agent' };

function startStub(responseStatus = 204) {
  const reports = [];
  const requests = [];
  const scheduler = createFakeScheduler();
  const fetch = async (url, options) => {
    requests.push({ url: url.href, method: options.method });
    reports.push(JSON.parse(options.body));
    return new Response(null, { status: responseStatus });
  };
  return { reports, requests, scheduler, fetch, baseUrl: 'http://127.0.0.1:17861' };
}

test('apply wires DSH events through the SDK and cleans up on unload', async () => {
  const stub = startStub();
  const fake = createFakeCtx();

  apply(fake.ctx, { baseUrl: stub.baseUrl + '/ignored?x=1', timeoutMs: 500 }, stub);
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 1);
  assert.equal(fake.effectFactories, 1);

  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await flushTasks();
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: 0, chunk: { type: 'reasoning-delta', index: 0, text: 'plan' } },
  });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 1, time: 0, chunk: { type: 'text-delta', index: 0, text: 'hello world' } },
  });
  await flushTasks();
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'end', attemptId: 'a1', revision: 0, index: 2, outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 } },
  });
  fake.emit('agent/status', { agent: AGENT, status: 'idle' });

  await flushTasks();
  assert.ok(stub.requests.every(({ url, method }) => url === stub.baseUrl + '/api/report' && method === 'POST'));
  assert.equal(stub.reports[0].state, 'thinking');
  assert.equal(stub.reports[0].tokensTotal, 0);
  assert.equal(stub.reports.at(-1).tokensTotal, 2);
  assert.ok(stub.reports.slice(1, -1).every(report => report.state === 'streaming'));
  assert.ok(stub.reports.every(({ seq }, i) => i === 0 || seq > stub.reports[i - 1].seq));
  assert.ok(stub.reports.every(({ producerId, runId, sentAt }) =>
    producerId === stub.reports[0].producerId && runId === stub.reports[0].runId && Number.isSafeInteger(sentAt)));

  fake.dispose();
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 0);
  const seen = stub.reports.length;
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await stub.scheduler.advance(12_000);
  assert.equal(stub.reports.length, seen);
});

test('unload during streaming reports idle and stops listening', async () => {
  const stub = startStub();
  const fake = createFakeCtx();

  apply(fake.ctx, { baseUrl: stub.baseUrl, timeoutMs: 500 }, stub);
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: 0, chunk: { type: 'text-delta', index: 0, text: 'abcdefgh' } },
  });
  await flushTasks();

  fake.dispose();
  await flushTasks();
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 0);

  const seen = stub.reports.length;
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await stub.scheduler.advance(12_000);
  assert.equal(stub.reports.length, seen);
});

test('listeners never throw on malformed payloads', async () => {
  const stub = startStub();
  const fake = createFakeCtx();
  apply(fake.ctx, { baseUrl: stub.baseUrl, timeoutMs: 500 }, stub);

  const throwingAgent = {
    get agent() {
      throw new Error('getter failed');
    },
  };

  assert.doesNotThrow(() => {
    fake.emit('agent/status', null);
    fake.emit('agent/status', {});
    fake.emit('agent/status', { agent: {}, status: 'running' });
    fake.emit('agent/status', throwingAgent);
    fake.emit('agent/assistant-stream', { agent: AGENT, frame: null });
    fake.emit('agent/assistant-stream', null);
    fake.emit('agent/error', null);
    fake.emit('agent/disposed', null);
  });
  await stub.scheduler.advance(12_000);
  assert.deepEqual(stub.reports, []);
  fake.dispose();
});

test('injected diagnostics report contract and delivery failures without leaking payloads', async () => {
  const stub = startStub(400);
  const fake = createFakeCtx();
  const logs = [];
  apply(fake.ctx, { baseUrl: stub.baseUrl, logger: entry => logs.push(entry) }, stub);
  fake.emit('agent/assistant-stream', {
    agent: AGENT, frame: { type: 'new-shape', content: 'private event text' },
  });
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await flushTasks();
  assert.equal(logs.find(entry => entry.component === 'dsh-bridge').lastError.code, 'event_contract:agent/assistant-stream');
  assert.equal(logs.find(entry => entry.component === 'sdk').lastError.status, 400);
  assert.doesNotMatch(JSON.stringify(logs), /private event text/);
  fake.dispose();
});
