import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { runChecks } from './check-daemon.mjs';

function positiveSetting(name, fallback, max) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  assert.ok(/^[0-9]+$/.test(raw) && value > 0 && value <= max, name + ' 需要 1 到 ' + max + ' 的整数');
  return value;
}

await runChecks(async ({ check, report, request, port, daemonOutput }) => {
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

  await check('SSE 写入积压超限后移除慢客户端', async () => {
    const maxReports = positiveSetting('HUD_CHECK_SSE_REPORTS', 2500, Number.MAX_SAFE_INTEGER);
    const waitMs = positiveSetting('HUD_CHECK_SSE_WAIT_MS', 3000, 2_147_483_647);
    assert.equal((await health()).sseClients, 0);
    const socket = createConnection({ host: '127.0.0.1', port });
    // The server may reset the socket when it drops the client.
    socket.on('error', () => {});
    let reports = 0;
    let sseClients;
    async function wasDropped() {
      ({ sseClients } = await health());
      return sseClients === 0 && /sse drop, clients=0 \(slow\)/.test(daemonOutput());
    }
    try {
      const ready = AbortSignal.timeout(3000);
      await once(socket, 'connect', { signal: ready });
      const firstChunk = once(socket, 'data', { signal: ready });
      socket.write('GET /events HTTP/1.1\r\nHost: 127.0.0.1\r\nX-HUD-Check-Slow-SSE: 1\r\n\r\n');
      const [data] = await firstChunk;
      socket.pause();
      assert.match(data.toString(), /^HTTP\/1\.1 200 /);
      ({ sseClients } = await health(ready));
      assert.equal(sseClients, 1);

      for (let i = 0; i < maxReports; i++) {
        const state = i % 2 === 0 ? 'streaming' : 'thinking';
        const { response } = await report(JSON.stringify({ state }));
        reports++;
        assert.equal(response.status, 200);
        if (reports % 100 === 0 && await wasDropped()) return;
      }
      const deadline = performance.now() + waitMs;
      while (performance.now() < deadline) {
        if (await wasDropped()) return;
        await delay(50);
      }
      assert.fail('未观察到 daemon 因积压移除慢连接');
    } catch (error) {
      const sample = daemonOutput().split('\n').findLast(line => line.startsWith('slow-sse sample '));
      throw new Error(
        error.message + '\nreports=' + reports + '/' + maxReports
        + ', sseClients=' + (sseClients ?? '未采样') + ', ' + (sample ?? 'writableLength=未采样'),
        { cause: error },
      );
    } finally {
      socket.destroy();
    }
  });
}, { preload: new URL('./slow-sse-preload.mjs', import.meta.url).href });
