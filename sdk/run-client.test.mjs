import assert from 'node:assert/strict';
import { createFakeScheduler } from '../test-support/fake-scheduler.mjs';
import test from 'node:test';
import { createHudRunClient } from './index.mjs';

test('SDK renews an active run, sends cumulative totals, and stops renewing at done', async t => {
  const reports = [];
  const scheduler = createFakeScheduler();
  const fetch = async (url, options) => {
    reports.push(JSON.parse(options.body));
    return new Response(null, { status: 204 });
  };
  const hud = createHudRunClient({ producerId: 'test-profile', fetch, scheduler });
  t.after(() => hud.close());

  await hud.state('thinking');
  hud.tokens(2);
  hud.tokens(3);
  await scheduler.advance(100);
  assert.equal(reports[1].tokensTotal, 5);
  assert.equal(reports[1].state, 'thinking');
  await hud.state('streaming');
  await scheduler.advance(2899);
  assert.equal(reports.length, 3);
  await scheduler.advance(1);
  const renewal = reports.at(-1);
  assert.equal(renewal.state, 'streaming');
  assert.equal(renewal.tokensTotal, 5);
  assert.ok(renewal.seq > 3);
  assert.ok(renewal.sentAt > reports[0].sentAt);
  assert.ok(reports.every(r => r.runId === renewal.runId && r.producerId === 'test-profile'));

  hud.tokens(4);
  await hud.done();
  assert.equal(reports.at(-1).state, 'done');
  assert.equal(reports.at(-1).tokensTotal, 9);
  const numberAtDone = reports.length;
  await scheduler.advance(9000);
  assert.equal(reports.length, numberAtDone);
  await hud.state('thinking');
  assert.notEqual(reports.at(-1).runId, renewal.runId);
  assert.equal(reports.at(-1).tokensTotal, 0);
  await hud.close();
  assert.equal(reports.at(-1).state, 'idle');
});

test('a terminal snapshot replaces queued updates and cancels the in-flight report', async t => {
  const reports = [];
  const scheduler = createFakeScheduler();
  let active = 0;
  let maxActive = 0;
  let cancelled = false;
  const fetch = async (url, options) => {
    const report = JSON.parse(options.body);
    reports.push(report);
    active++;
    maxActive = Math.max(active, maxActive);
    try {
      if (report.state === 'thinking') {
        await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => {
          cancelled = true;
          reject(options.signal.reason);
        }, { once: true }));
      }
      return new Response(null, { status: 204 });
    } finally {
      active--;
    }
  };
  const hud = createHudRunClient({ timeoutMs: 30_000, fetch, scheduler });
  t.after(() => hud.close());
  const first = hud.state('thinking');
  const superseded = hud.state('streaming');
  hud.tokens(6);
  const done = hud.done();
  assert.equal(superseded, done);
  assert.equal(cancelled, true);
  await Promise.all([first, done]);
  await hud.close();
  assert.equal(maxActive, 1);
  assert.equal(hud.getDiagnostics().cancelled, 1);
  assert.deepEqual(reports.map(r => [r.state, r.tokensTotal]), [['thinking', 0], ['done', 6]]);
  assert.ok(reports[1].seq > reports[0].seq);
});
