import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import net from 'node:net';
import { launch, start } from './service.mjs';

async function rejected(t, env, pattern) {
  const child = launch(t, env);
  let log = '';
  child.stderr.setEncoding('utf8').on('data', part => log += part);
  const [code] = await once(child, 'close');
  assert.equal(code, 2, log);
  assert.match(log, pattern);
}

test('normal startup', async t => {
  const get = await start(t);
  assert.equal((await (await get('/health')).json()).ok, true);
});
test('occupied port', async t => {
  const holder = net.createServer();
  holder.listen(0, '127.0.0.1');
  await once(holder, 'listening');
  t.after(() => holder.close());
  await rejected(t, { HUD_PORT: String(holder.address().port) }, /已被占用/);
});
test('invalid port', async t => {
  for (const HUD_PORT of ['0', '65536', '1.5', 'abc'])
    await rejected(t, { HUD_PORT }, /HUD_PORT.*65535/);
});
test('invalid host', t => rejected(t, { HUD_HOST: 'bad host!' }, /HUD_HOST.*127\.0\.0\.1/));
