import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createHudRunClient } from './index.mjs';

test('SDK renews an active run, sends cumulative totals, and stops renewing at done', async t => {
  const reports = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    reports.push(JSON.parse(options.body));
    return new Response(null, { status: 204 });
  };
  const hud = createHudRunClient({ producerId: 'test-profile' });
  t.after(async () => {
    await hud.close();
    globalThis.fetch = original;
  });

  await hud.state('thinking');
  hud.tokens(2);
  hud.tokens(3);
  await delay(150);
  assert.equal(reports[1].tokensTotal, 5);
  assert.equal(reports[1].state, 'thinking');
  await hud.state('streaming');
  await delay(3100);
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
  await hud.state('thinking');
  assert.notEqual(reports.at(-1).runId, renewal.runId);
  assert.equal(reports.at(-1).tokensTotal, 0);
  await hud.close();
  assert.equal(reports.at(-1).state, 'idle');
});

test('a final snapshot is retried once with the same sequence and total', async t => {
  const reports = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const report = JSON.parse(options.body);
    reports.push(report);
    if (report.state === 'done') throw new Error('response lost');
    return new Response(null, { status: 204 });
  };
  t.after(() => { globalThis.fetch = original; });
  const hud = createHudRunClient();
  await hud.state('streaming');
  hud.tokens(6);
  await hud.done();
  await hud.close();
  assert.equal(reports.length, 3);
  assert.equal(reports[1].tokensTotal, 6);
  assert.deepEqual(reports[1], reports[2]);
});
