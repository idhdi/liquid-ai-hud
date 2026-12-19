import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagnostics } from './diagnostics.mjs';
import { createHudClient } from './index.mjs';

test('counts and updates errors on every failure and rate-limits the sink', () => {
  let now = 0;
  const entries = [];
  const diagnostics = createDiagnostics({
    component: 'test', now: () => now,
    logger: { warn: entry => { entries.push(entry); throw Error('sink failed'); } },
  });
  diagnostics.fail('transport');
  diagnostics.fail('http_rejected', 400);
  assert.equal(diagnostics.snapshot().failures, 2);
  assert.deepEqual(diagnostics.snapshot().lastError, { code: 'http_rejected', at: 0, status: 400 });
  assert.equal(entries.length, 1);
  now = 10_000;
  diagnostics.fail('timeout');
  assert.equal(entries.length, 2);
  assert.equal(entries[1].failures, 3);
  assert.equal(entries[1].lastError.code, 'timeout');
});

test('the default SDK records rejection and drops without logging or rejecting the host', async t => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const logs = [];
  console.warn = (...args) => logs.push(args);
  globalThis.fetch = async () => new Response('sensitive response', { status: 400 });
  t.after(() => { globalThis.fetch = originalFetch; console.warn = originalWarn; });
  const hud = createHudClient();
  await hud.state('thinking');
  await hud.close();
  const stats = hud.getDiagnostics();
  assert.equal(stats.attempted, 2);
  assert.equal(stats.dropped, 2);
  assert.equal(stats.rejected, 2);
  assert.equal(stats.failures, 2);
  assert.equal(stats.lastError.status, 400);
  assert.doesNotMatch(JSON.stringify(stats), /sensitive response/);
  assert.deepEqual(logs, []);
});
