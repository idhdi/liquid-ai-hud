import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { apply } from '../index.js';
import { createFakeCtx } from '../tools/fake-ctx.mjs';

const EVENTS = ['agent/status', 'agent/assistant-stream', 'agent/error', 'agent/disposed'];
const AGENT = { id: 'apply-agent' };

async function startStub(responseStatus = 204) {
  const reports = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/api/report') {
        reports.push(JSON.parse(body));
        res.writeHead(responseStatus);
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
  assert.equal(fake.effectFactories, 1);

  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await waitFor(() => stub.reports.some(report => report.state === 'thinking'));
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: 0, chunk: { type: 'reasoning-delta', index: 0, text: 'plan' } },
  });
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'chunk', attemptId: 'a1', revision: 0, index: 1, time: 0, chunk: { type: 'text-delta', index: 0, text: 'hello world' } },
  });
  await waitFor(() => stub.reports.some(report => report.state === 'streaming'));
  fake.emit('agent/assistant-stream', {
    agent: AGENT,
    frame: { type: 'end', attemptId: 'a1', revision: 0, index: 2, outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 } },
  });
  fake.emit('agent/status', { agent: AGENT, status: 'idle' });

  await waitFor(() => stub.reports.at(-1)?.state === 'done');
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

test('injected diagnostics report contract and delivery failures without leaking payloads', async t => {
  const stub = await startStub(400);
  t.after(() => stub.close());
  const fake = createFakeCtx();
  const logs = [];
  apply(fake.ctx, { baseUrl: stub.baseUrl, logger: entry => logs.push(entry) });
  fake.emit('agent/assistant-stream', {
    agent: AGENT, frame: { type: 'new-shape', content: 'private event text' },
  });
  fake.emit('agent/status', { agent: AGENT, status: 'running' });
  await waitFor(() => logs.some(entry => entry.component === 'sdk'));
  assert.equal(logs.find(entry => entry.component === 'dsh-bridge').lastError.code, 'event_contract:agent/assistant-stream');
  assert.equal(logs.find(entry => entry.component === 'sdk').lastError.status, 400);
  assert.doesNotMatch(JSON.stringify(logs), /private event text/);
  fake.dispose();
});
