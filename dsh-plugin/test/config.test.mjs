import assert from 'node:assert/strict';
import test from 'node:test';
import { Config, apply } from '../index.js';
import { createFakeCtx } from '../tools/fake-ctx.mjs';

const DEFAULT_BASE_URL = 'http://127.0.0.1:17861';
const DEFAULT_TIMEOUT_MS = 1000;

test('Config is a native DSH schema with the historical defaults', () => {
  assert.equal(Reflect.get(Config, Symbol.for('schemastery')), true);
  assert.deepEqual(Config({}), { baseUrl: DEFAULT_BASE_URL, timeoutMs: DEFAULT_TIMEOUT_MS });
  assert.deepEqual(
    Config({ baseUrl: null, timeoutMs: undefined }),
    { baseUrl: DEFAULT_BASE_URL, timeoutMs: DEFAULT_TIMEOUT_MS },
  );
});

test('Config accepts http(s) loopback URLs and the timeout range', () => {
  for (const baseUrl of [
    'http://127.0.0.1:17861',
    'http://127.0.0.1:65535',
    'https://localhost',
    'http://LOCALHOST:17861/path?x=1#fragment',
    'http://[::1]:17861',
    'HTTP://127.0.0.1',
  ]) {
    assert.equal(Config({ baseUrl }).baseUrl, baseUrl);
  }

  assert.equal(Config({ timeoutMs: 50 }).timeoutMs, 50);
  assert.equal(Config({ timeoutMs: 30_000 }).timeoutMs, 30_000);
  assert.equal(Config({ timeoutMs: 125.5 }).timeoutMs, 125.5);
});

test('Config rejects remote, non-http(s), credentialed, and out-of-range values', () => {
  for (const baseUrl of [
    'http://example.com',
    'http://localhost.evil.com',
    'http://127.0.0.1@evil.com',
    'http://user:pass@localhost:17861',
    'ftp://localhost:17861',
    'ws://127.0.0.1:17861',
    'http://127.0.0.1:65536',
    'not a url',
  ]) {
    assert.throws(() => Config({ baseUrl }), /baseUrl/);
  }

  for (const timeoutMs of [49, 30_001, '1000', Number.POSITIVE_INFINITY]) {
    assert.throws(() => Config({ timeoutMs }), /timeoutMs/);
  }
});

test('apply keeps runtime validation and fallback for programmatic config', () => {
  const fake = createFakeCtx();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    apply(fake.ctx, { baseUrl: 'http://example.com', timeoutMs: 10 });
    assert.equal(fake.listenerCount('agent/status'), 1);
    fake.dispose();
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /baseUrl must be/);
  assert.match(warnings[1], /timeoutMs must be/);
});
