import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { spawn } from 'node:child_process';
import { createSseClients } from './sse.mjs';

function client() {
  return Object.assign(new EventEmitter(), {
    writableLength: 0,
    write(frame) { this.last = frame; return false; },
    destroy() { this.destroyed = true; },
  });
}

for (const method of ['publish', 'heartbeat']) {
  test(method + ' isolates failed streams', () => {
    const streams = createSseClients();
    const good = client();
    streams.add(good);
    good.writableLength = 65536;
    for (const state of [
      { closed: true }, { writableEnded: true }, { writableLength: 65537 },
      { write() { throw Error('broken'); } },
      { write() { this.writableLength = 65537; } },
    ]) {
      const bad = client();
      streams.add(bad);
      Object.assign(bad, state);
      streams[method]({ n: 1 });
      assert.equal(bad.destroyed, true);
      assert.equal(streams.size, 1);
    }
    assert.equal(good.last, method === 'publish' ? 'data: {"n":1}\n\n' : ': heartbeat\n\n');
    good.emit('error', Error('socket'));
    assert.equal(streams.size, 0);
  });
}

test('health tracks real HTTP streams', { timeout: 25000 }, async t => {
  const child = spawn(process.execPath, ['sidecars/liquid_hud/server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', HUD_PORT: undefined },
  });
  t.after(() => child.kill());
  const [line] = await once(child.stdout, 'data');
  const url = String(line).match(/http:\/\/\S+/)[0];
  async function count() {
    return (await (await fetch(url + '/health')).json()).sseClients;
  }
  await fetch(url + '/events', { method: 'HEAD' });
  assert.equal(await count(), 0);
  const a = await fetch(url + '/events');
  const b = await fetch(url + '/events');
  assert.equal(await count(), 2);
  const reader = a.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /event: ready/);
  await b.body.cancel();
  async function waitCount(n) {
    for (let i = 0; i < 50 && await count() !== n; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(await count(), n);
  }
  await waitCount(1);
  assert.match(Buffer.from((await reader.read()).value).toString(), /: heartbeat/);
  await reader.cancel();
  await waitCount(0);
});
