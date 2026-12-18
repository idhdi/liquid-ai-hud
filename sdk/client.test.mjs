import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createHudClient } from './index.mjs';

function withFetch(t, handler = async () => new Response(null, { status: 204 })) {
  const original = globalThis.fetch;
  const reports = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url.pathname, '/api/report');
    assert.equal(options.method, 'POST');
    reports.push(JSON.parse(options.body));
    return handler(options);
  };
  t.after(() => { globalThis.fetch = original; });
  return reports;
}

test('merges token increments in a 100 ms window', async t => {
  const reports = withFetch(t);
  const hud = createHudClient();
  hud.tokens(2);
  hud.tokens(3);
  assert.deepEqual(reports, []);
  await delay(150);
  assert.deepEqual(reports, [{ tokens: 5 }]);
  await hud.close();
});

test('done flushes tokens before it sends the state', async t => {
  const reports = withFetch(t);
  const hud = createHudClient();
  await hud.state('thinking');
  hud.tokens(4);
  await hud.queue(2);
  await hud.done();
  await hud.close();
  assert.deepEqual(reports, [{ state: 'thinking' }, { queue: 2 }, { tokens: 4 }, { state: 'done' }]);
});

test('close flushes once, drains requests and ignores new calls', async t => {
  const reports = withFetch(t);
  const hud = createHudClient();
  hud.tokens(2);
  hud.tokens();
  const closing = hud.close();
  assert.equal(hud.close(), closing);
  hud.tokens(99);
  await hud.done();
  await hud.queue(4);
  assert.deepEqual(reports, [{ tokens: 3 }]);
});

test('keeps token reports within the daemon limit', async t => {
  const reports = withFetch(t);
  const hud = createHudClient();
  hud.tokens(1_000_000);
  hud.tokens(5);
  await hud.close();
  assert.deepEqual(reports, [{ tokens: 1_000_000 }, { tokens: 5 }]);
});

test('network and HTTP failures are silent and later requests still run', async t => {
  let attempts = 0;
  const reports = withFetch(t, async () => {
    if (++attempts === 1) throw new TypeError('fetch failed');
    return new Response(null, { status: attempts === 2 ? 503 : 200 });
  });
  const hud = createHudClient();
  await hud.state('thinking');
  await hud.queue(1);
  await hud.done();
  await hud.close();
  assert.deepEqual(reports, [{ state: 'thinking' }, { queue: 1 }, { state: 'done' }]);
});

test('a timed out request is aborted without rejecting the host', async t => {
  let abortReason;
  const reports = withFetch(t, options => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      abortReason = options.signal.reason;
      reject(abortReason);
    }, { once: true });
  }));
  const hud = createHudClient({ timeoutMs: 30 });
  // Native fetch keeps the event loop alive for I/O. The mock has no socket.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    hud.tokens(2);
    await hud.close();
  } finally {
    clearTimeout(keepAlive);
  }
  assert.equal(abortReason?.name, 'TimeoutError');
  assert.deepEqual(reports, [{ tokens: 2 }]);
});
