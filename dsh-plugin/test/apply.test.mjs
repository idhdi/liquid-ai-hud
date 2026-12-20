import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { apply } from '../index.js';
import { createFakeCtx } from '../tools/fake-ctx.mjs';

const EVENTS = ['agent/status', 'agent/assistant-stream', 'agent/error', 'agent/disposed'];
const AGENT = { id: 'apply-agent' };

async function startStub() {
  const reports = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/api/report') {
        reports.push(JSON.parse(body));
        res.writeHead(204);
      } else {
        res.writeHead(404);
      }
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    reports,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for reports');
}

test('apply wires DSH events through the SDK and cleans up on unload', async (t) => {
  const stub = await startStub();
  t.after(() => stub.close());
  const fake = createFakeCtx();

  apply(fake.ctx, { baseUrl: stub.baseUrl + '/ignored?x=1', timeoutMs: 500 });
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 1);
  assert.equal(fake.listenerCount('loader/volatile-update'), 1);
  assert.equal(fake.effectFactories, 1);

  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: 0, chunk: { type: 'reasoning-delta', index: 0, text: 'plan' } },
  });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 1, time: 0, chunk: { type: 'text-delta', index: 0, text: 'hello world' } },
  });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'end', attemptId: 'a1', revision: 0, index: 2, outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 } },
  });
  fake.emit('agent/status', { agent: AGENT, status: 'idle' });

  await waitFor(() => stub.reports.length >= 4);
  assert.deepEqual(stub.reports, [
    { state: 'thinking' },
    { tokens: 2 },
    { state: 'streaming' },
    { state: 'done' },
  ]);

  fake.dispose();
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 0);
  assert.equal(fake.listenerCount('loader/volatile-update'), 0);
  const seen = stub.reports.length;
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await delay(400);
  assert.equal(stub.reports.length, seen);
});

test('unload during streaming reports idle and stops listening', async (t) => {
  const stub = await startStub();
  t.after(() => stub.close());
  const fake = createFakeCtx();

  apply(fake.ctx, { baseUrl: stub.baseUrl, timeoutMs: 500 });
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: 0, chunk: { type: 'text-delta', index: 0, text: 'abcdefgh' } },
  });
  await waitFor(() => stub.reports.some((report) => report.state === 'streaming'));

  fake.dispose();
  await waitFor(() => stub.reports.at(-1)?.state === 'idle');
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 0);
  assert.equal(fake.listenerCount('loader/volatile-update'), 0);

  const seen = stub.reports.length;
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await delay(200);
  assert.equal(stub.reports.length, seen);
});

test('listeners never throw on malformed payloads', async (t) => {
  const stub = await startStub();
  t.after(() => stub.close());
  const fake = createFakeCtx();
  apply(fake.ctx, { baseUrl: stub.baseUrl, timeoutMs: 500 });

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
  await delay(50);
  assert.deepEqual(stub.reports, []);
  fake.dispose();
});

test('volatile config updates retarget reporting without remounting', async (t) => {
  const first = await startStub();
  const second = await startStub();
  t.after(() => first.close());
  t.after(() => second.close());
  const fake = createFakeCtx();

  const baseUrl = {
    value: first.baseUrl,
    get() { return this.value; },
  };
  const timeoutMs = {
    value: 500,
    get() { return this.value; },
  };
  apply(fake.ctx, { baseUrl, timeoutMs });
  assert.equal(fake.effectFactories, 1);
  assert.equal(fake.listenerCount('loader/volatile-update'), 1);

  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await waitFor(() => first.reports.some((report) => report.state === 'thinking'));
  assert.deepEqual(first.reports, [{ state: 'thinking' }]);

  baseUrl.value = second.baseUrl + '/ignored?x=1';
  timeoutMs.value = 750;
  fake.emit('loader/volatile-update', [['baseUrl'], ['timeoutMs']]);

  // Retiring the old client lets its daemon leave the active state at once.
  await waitFor(() => first.reports.some((report) => report.state === 'idle'));
  const firstCount = first.reports.length;

  // The same bridge instance keeps running and now reports to the new origin.
  fake.emit('agent/status', { agent: AGENT, status: 'idle' });
  await waitFor(() => second.reports.some((report) => report.state === 'done'));
  assert.deepEqual(second.reports, [{ state: 'done' }]);
  assert.equal(first.reports.length, firstCount);
  assert.equal(fake.effectFactories, 1);

  fake.dispose();
  for (const event of EVENTS) assert.equal(fake.listenerCount(event), 0);
  assert.equal(fake.listenerCount('loader/volatile-update'), 0);
});
