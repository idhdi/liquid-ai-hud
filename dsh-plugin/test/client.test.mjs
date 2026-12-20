import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const CLIENT_SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const SLOT_KEY = 'liquid-ai-hud-dsh#liquid-ai-hud-bridge';
const ROW_ID = 'liquid-ai-hud-bridge';
const plain = (value) => JSON.parse(JSON.stringify(value));

function loadClientModule() {
  let definition;
  const window = {
    __ModuleLoader__: {
      load(value) { definition = value; },
    },
  };
  vm.runInNewContext(CLIENT_SOURCE, { window, URL }, { filename: 'dsh-plugin/client.js' });
  assert.ok(definition, 'client.js must register a module factory');
  return definition;
}

function materialize() {
  const definition = loadClientModule();
  const react = {
    Fragment: Symbol('Fragment'),
    createElement() {},
    useState() {},
    useRef() {},
    useEffect() {},
  };
  return definition.factory((name) => {
    assert.equal(name, 'react');
    return react;
  });
}

function createFakeClientCtx() {
  const state = {
    localeRegistrations: [],
    localeUnregistered: 0,
    watched: [],
    whileServed: false,
    injectedSlots: [],
    registrations: [],
    unregistered: 0,
    effects: [],
  };
  const ctx = {
    locale: {
      bind(namespace) {
        return (key) => `${namespace}.${key}`;
      },
      register(namespace, dicts) {
        state.localeRegistrations.push({ namespace, dicts });
        return () => { state.localeUnregistered += 1; };
      },
    },
    configForms: {
      whileServed(namespaces, register) {
        state.watched.push(...namespaces);
        state.whileServed = true;
        const off = register(new Set(namespaces));
        return () => {
          state.whileServed = false;
          if (typeof off === 'function') off();
        };
      },
    },
    slots: {
      inject(name, callback) {
        state.injectedSlots.push(name);
        return callback();
      },
      register(options, component) {
        state.registrations.push({ options, component });
        return () => {
          state.registrations = state.registrations.filter((entry) => entry.options !== options);
          state.unregistered += 1;
        };
      },
    },
    effect(factory, label) {
      const cleanup = factory();
      state.effects.push({ cleanup, label });
      return () => {};
    },
  };
  return {
    ctx,
    state,
    dispose() {
      while (state.effects.length > 0) state.effects.pop().cleanup();
    },
  };
}

test('client.js registers a lazy module factory for the HUD package', () => {
  const definition = loadClientModule();
  assert.equal(definition.id, 'liquid-ai-hud-dsh');
  assert.equal(typeof definition.factory, 'function');
});

test('client apply registers the row config slot and withdraws it on dispose', () => {
  const exports = materialize();
  assert.deepEqual(plain(exports.inject), ['slots', 'locale', 'configForms']);
  const fake = createFakeClientCtx();

  exports.apply(fake.ctx);

  assert.deepEqual(fake.state.watched, [ROW_ID]);
  assert.deepEqual(fake.state.injectedSlots, ['plugins.row.config']);
  assert.equal(fake.state.registrations.length, 1);
  const [{ options, component }] = fake.state.registrations;
  assert.equal(options.name, 'plugins.row.config');
  assert.equal(options.key, SLOT_KEY);
  assert.equal(options.locale, 'liquid-ai-hud');
  assert.equal(typeof component, 'function');

  assert.equal(fake.state.localeRegistrations.length, 1);
  const [{ namespace, dicts }] = fake.state.localeRegistrations;
  assert.equal(namespace, 'liquid-ai-hud');
  assert.deepEqual(Object.keys(dicts).sort(), ['en', 'zh']);
  assert.deepEqual(Object.keys(dicts.en).sort(), Object.keys(dicts.zh).sort());
  for (const key of ['baseUrlHint', 'timeoutMsHint', 'saveRejected', 'saveError']) {
    assert.equal(typeof dicts.en[key], 'string');
    assert.equal(typeof dicts.zh[key], 'string');
  }

  fake.dispose();
  assert.equal(fake.state.localeUnregistered, 1);
  assert.equal(fake.state.whileServed, false);
  assert.equal(fake.state.registrations.length, 0);
});

test('baseUrl validation accepts only loopback origins and normalizes them', () => {
  const { validateBaseUrl } = materialize().__test;
  for (const [input, expected] of [
    ['http://127.0.0.1:17861', 'http://127.0.0.1:17861'],
    ['http://127.0.0.1:17861/', 'http://127.0.0.1:17861'],
    ['https://localhost', 'https://localhost'],
    ['http://LOCALHOST:80/', 'http://localhost'],
    ['http://[::1]:17861', 'http://[::1]:17861'],
    ['HTTP://127.0.0.1', 'http://127.0.0.1'],
    ['http://127.0.0.1:65535', 'http://127.0.0.1:65535'],
    [' http://127.0.0.1:17861 ', 'http://127.0.0.1:17861'],
  ]) {
    assert.deepEqual(plain(validateBaseUrl(input)), { ok: true, value: expected }, input);
  }

  for (const [input, error] of [
    ['http://example.com', 'baseUrlRemote'],
    ['http://localhost.evil.com', 'baseUrlRemote'],
    ['http://127.0.0.1@evil.com', 'baseUrlRemote'],
    ['http://user:pass@localhost:17861', 'baseUrlCredentials'],
    ['ftp://localhost:17861', 'baseUrlScheme'],
    ['ws://127.0.0.1:17861', 'baseUrlScheme'],
    ['http://127.0.0.1:65536', 'baseUrlInvalid'],
    ['http://127.0.0.1:0', 'baseUrlPortZero'],
    ['http://127.0.0.1:17861/hud', 'baseUrlNotOrigin'],
    ['http://127.0.0.1:17861?x=1', 'baseUrlNotOrigin'],
    ['http://127.0.0.1:17861#fragment', 'baseUrlNotOrigin'],
    ['not a url', 'baseUrlInvalid'],
    ['', 'baseUrlRequired'],
  ]) {
    assert.deepEqual(plain(validateBaseUrl(input)), { ok: false, error }, input);
  }
});

test('timeout validation enforces the runtime range and floors fractions', () => {
  const { validateTimeout } = materialize().__test;
  for (const [input, expected] of [
    ['50', 50],
    ['30000', 30000],
    ['1000', 1000],
    [' 125.9 ', 125],
    ['1e3', 1000],
    ['0100', 100],
  ]) {
    assert.deepEqual(plain(validateTimeout(input)), { ok: true, value: expected }, input);
  }
  for (const input of ['', '49', '30001', 'NaN', 'Infinity', 'abc', '-50', '1,000']) {
    assert.deepEqual(plain(validateTimeout(input)), { ok: false, error: input === '' ? 'timeoutMsRequired' : 'timeoutMsInvalid' }, input);
  }
});

test('save plan writes only changed valid fields and can restore defaults', () => {
  const { buildSavePlan, DEFAULTS } = materialize().__test;
  const accepted = { baseUrl: 'http://127.0.0.1:17861', timeoutMs: 1000 };

  assert.deepEqual(plain(buildSavePlan({ ...DEFAULTS }, accepted)), {
    ok: true,
    errors: {},
    ops: [],
    values: { baseUrl: 'http://127.0.0.1:17861', timeoutMs: 1000 },
  });

  assert.deepEqual(plain(buildSavePlan({
    baseUrl: 'https://localhost:443/',
    timeoutMs: '2500.9',
  }, accepted)), {
    ok: true,
    errors: {},
    ops: [
      { op: 'set', path: ['baseUrl'], value: 'https://localhost' },
      { op: 'set', path: ['timeoutMs'], value: 2500 },
    ],
    values: { baseUrl: 'https://localhost', timeoutMs: 2500 },
  });

  // A trailing slash normalizes to the already accepted origin: no write.
  assert.deepEqual(plain(buildSavePlan({
    baseUrl: 'http://127.0.0.1:17861/',
    timeoutMs: '1000',
  }, accepted)).ops, []);

  const invalid = plain(buildSavePlan({
    baseUrl: 'http://example.com',
    timeoutMs: '10',
  }, accepted));
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.ops, []);
  assert.deepEqual(invalid.errors, {
    baseUrl: 'baseUrlRemote',
    timeoutMs: 'timeoutMsInvalid',
  });

  const custom = { baseUrl: 'https://localhost:8443', timeoutMs: 2500 };
  assert.deepEqual(plain(buildSavePlan({ ...DEFAULTS }, custom)), {
    ok: true,
    errors: {},
    ops: [
      { op: 'set', path: ['baseUrl'], value: 'http://127.0.0.1:17861' },
      { op: 'set', path: ['timeoutMs'], value: 1000 },
    ],
    values: { baseUrl: 'http://127.0.0.1:17861', timeoutMs: 1000 },
  });
});

test('accepted config is read from the owner-supplied form snapshot', () => {
  const { readAccepted, formatAccepted } = materialize().__test;
  assert.deepEqual(plain(readAccepted(undefined)), {
    baseUrl: 'http://127.0.0.1:17861',
    timeoutMs: 1000,
  });
  assert.deepEqual(plain(readAccepted({
    state: { value: { baseUrl: 'https://localhost:8443', timeoutMs: 2500 } },
  })), {
    baseUrl: 'https://localhost:8443',
    timeoutMs: 2500,
  });
  assert.deepEqual(plain(formatAccepted({ baseUrl: 'https://localhost', timeoutMs: 2500 })), {
    baseUrl: 'https://localhost',
    timeoutMs: '2500',
  });
});
