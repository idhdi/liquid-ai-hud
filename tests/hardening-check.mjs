import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { start } from './service.mjs';

test('three SSE clients disconnect and the same server stays alive', async t => {
  const get = await start(t);
  const health = async () => (await get('/health')).json();
  assert.equal((await health()).sseClients, 0);
  const clients = await Promise.all([get('/events'), get('/events'), get('/events')]);
  for (const res of clients) assert.match(res.headers.get('content-type'), /^text\/event-stream/);
  assert.equal((await health()).sseClients, 3);
  await Promise.all(clients.map(res => res.body.cancel()));
  for (let i = 0; i < 80 && (await health()).sseClients !== 0; i++) await delay(20);
  const state = await health();
  assert.equal(state.sseClients, 0);
  assert.equal(state.ok, true);
  assert.match(await (await get('/')).text(), /<html/i);
});
