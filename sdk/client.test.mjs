import assert from 'node:assert/strict';
import { createFakeScheduler } from '../test-support/fake-scheduler.mjs';
import test from 'node:test';
import { createHudClient } from './index.mjs';

const ok = () => new Response(null, { status: 204 });

function withFetch(t, handler = async () => ok()) {
  const reports = [];
  const scheduler = createFakeScheduler();
  const fetch = async (url, options) => {
    reports.push({ path: url.pathname, method: options.method, ...JSON.parse(options.body) });
    return handler(options);
  };
  t.after(() => {
    for (const { path, method } of reports) {
      assert.equal(path, '/api/report');
      assert.equal(method, 'POST');
    }
  });
  return { reports, options: { fetch, scheduler } };
}

test('merges token increments without making or changing a state', async t => {
  const { reports, options } = withFetch(t);
  const hud = createHudClient(options);
  hud.tokens(50);
  assert.equal(reports.length, 0);
  await hud.state('thinking');
  hud.tokens(2);
  hud.tokens(3);
  assert.equal(reports.length, 1);
  await options.scheduler.advance(99);
  assert.equal(reports.length, 1);
  await options.scheduler.advance(1);
  assert.deepEqual(reports.map(({ state, tokensTotal }) => [state, tokensTotal]), [
    ['thinking', 0], ['thinking', 5],
  ]);
  await hud.close();
});

test('done carries pending counts and queue in the terminal snapshot', async t => {
  const { reports, options } = withFetch(t);
  const hud = createHudClient(options);
  await hud.state('streaming');
  await hud.queue(2);
  hud.tokens(4);
  await hud.done();
  await hud.close();
  assert.deepEqual(reports.map(({ state, tokensTotal, queue }) => [state, tokensTotal, queue]), [
    ['streaming', 0, 0], ['streaming', 0, 2], ['done', 4, 2],
  ]);
});

test('close sends the final total once and ignores new calls', async t => {
  const { reports, options } = withFetch(t);
  const hud = createHudClient(options);
  await hud.state('streaming');
  hud.tokens(1_000_000);
  hud.tokens(5);
  const closing = hud.close();
  assert.equal(hud.close(), closing);
  hud.tokens(99);
  await hud.done();
  assert.deepEqual(reports.map(({ state, tokensTotal }) => [state, tokensTotal]), [
    ['streaming', 0], ['idle', 1_000_005],
  ]);
});

test('network and HTTP failures are silent and later requests still run', async t => {
  let attempts = 0;
  const { reports, options } = withFetch(t, async () => {
    if (++attempts === 1) throw new TypeError('fetch failed');
    return new Response(null, { status: attempts === 2 ? 503 : 200 });
  });
  const hud = createHudClient(options);
  await hud.state('thinking');
  await hud.queue(1);
  await hud.done();
  await hud.close();
  assert.deepEqual(reports.map(r => r.state), ['thinking', 'thinking', 'done']);
});

test('a timed out request is dropped without retrying or rejecting the host', async t => {
  let aborted = false;
  const { reports, options } = withFetch(t, options => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      aborted = true;
      reject(options.signal.reason);
    }, { once: true });
  }));
  const hud = createHudClient({ ...options, timeoutMs: 30 });
  const pending = hud.state('thinking');
  await options.scheduler.advance(29);
  assert.equal(aborted, false);
  await options.scheduler.advance(1);
  await pending;
  assert.equal(aborted, true);
  assert.equal(reports.length, 1);
  assert.equal(hud.getDiagnostics().timedOut, 1);
  const closing = hud.close();
  await options.scheduler.advance(30);
  await closing;
  assert.equal(reports.length, 2);
});

test('while blocked, updates share one pending slot and retain the latest values', async t => {
  let release;
  let calls = 0;
  const { reports, options } = withFetch(t, () => ++calls === 1 ? new Promise(resolve => { release = resolve; }) : ok());
  const hud = createHudClient(options);
  const first = hud.state('thinking');
  const pending = hud.state('streaming');
  for (let i = 0; i < 1000; i++) {
    hud.tokens();
    assert.equal(hud.queue(i % 10), pending);
  }
  assert.equal(reports.length, 1);
  release(ok());
  await Promise.all([first, pending]);
  assert.equal(reports.length, 2);
  assert.equal(reports[1].state, 'streaming');
  assert.equal(reports[1].tokensTotal, 1000);
  assert.equal(reports[1].queue, 9);
  assert.equal(hud.getDiagnostics().coalesced, 1000);
  await hud.close();
});
