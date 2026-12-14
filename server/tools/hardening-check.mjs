import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { runChecks } from './check-daemon.mjs';

await runChecks(17996, async ({ check, report, request }) => {
  await check('100 KiB 请求体返回 413 JSON', async () => {
    const { response, data } = await report('{}' + ' '.repeat(100 * 1024 - 2));
    assert.equal(response.status, 413);
    assert.equal(data.error, 'body too large');
  });

  await check('chunked 100 KiB 请求体也返回 413', async () => {
    const encoder = new TextEncoder();
    const prefix = '{"pad":"';
    const suffix = '"}';
    const paddingSize = 100 * 1024 - prefix.length - suffix.length;
    const chunkSize = 12_800;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(prefix));
        for (let offset = 0; offset < paddingSize; offset += chunkSize) {
          controller.enqueue(encoder.encode('x'.repeat(Math.min(chunkSize, paddingSize - offset))));
        }
        controller.enqueue(encoder.encode(suffix));
        controller.close();
      },
    });
    const response = await request('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      duplex: 'half',
    });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).error, 'body too large');
  });

  async function health(signal) {
    const response = await request('/health', signal ? { signal } : {});
    assert.equal(response.status, 200);
    return response.json();
  }

  await check('413 后 /health 仍正常', async () => {
    assert.equal((await health()).ok, true);
  });

  const streams = [new AbortController(), new AbortController()];
  let connected = false;
  try {
    await check('两个 SSE 客户端连上后 sseClients >= 2', async () => {
      const ready = AbortSignal.timeout(3000);
      const abort = () => streams.forEach(stream => stream.abort());
      ready.addEventListener('abort', abort, { once: true });
      try {
        const responses = await Promise.all(streams.map(({ signal }) => request('/events', { signal })));
        for (const response of responses) {
          assert.equal(response.status, 200);
          assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
        }
        assert.ok((await health(ready)).sseClients >= 2);
        connected = true;
      } finally {
        ready.removeEventListener('abort', abort);
      }
    });
  } finally {
    for (const stream of streams) stream.abort();
  }

  await check('两个客户端断开后 3 秒内 sseClients 回到 0', async () => {
    assert.ok(connected, 'SSE 未成功连上');
    const signal = AbortSignal.timeout(3000);
    while (!signal.aborted) {
      if ((await health(signal)).sseClients === 0) return;
      await delay(50);
    }
    assert.fail('sseClients 未在 3 秒内归零');
  });
  await check('SSE 断开后普通 report 返回 200', async () => {
    const { response } = await report('{"state":"thinking"}');
    assert.equal(response.status, 200);
  });
});
