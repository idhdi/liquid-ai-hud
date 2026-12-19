import assert from 'node:assert/strict';
import { runChecks } from './check-daemon.mjs';

await runChecks(async ({ check, report, request }) => {
  await check('空对象返回 200', async () => {
    const { response } = await report('{}');
    assert.equal(response.status, 200);
  });
  await check('thinking 更新 snapshot，单独上报 token 只更新计数', async () => {
    const { response } = await report('{"state":"thinking"}');
    assert.equal(response.status, 200);
    const snapshot = await request('/api/snapshot');
    assert.equal(snapshot.status, 200);
    assert.equal((await snapshot.json()).state, 'thinking');
    const increment = await report('{"tokens":3}');
    assert.equal(increment.response.status, 200);
    assert.equal(increment.data.snapshot.state, 'thinking');
    assert.equal(increment.data.snapshot.tokensTotal, 3);
  });

  let invalidResponse;
  for (const [body, message] of [
    ['[]', 'body must be a JSON object'],
    ['"x"', 'body must be a JSON object'],
    ['123', 'body must be a JSON object'],
    ['true', 'body must be a JSON object'],
    ['null', 'body must be a JSON object'],
    ['{"state":"foo"}', 'state must be'],
    ['{"tokens":-1}', 'tokens must be'],
    ['{"temp":"hot"}', 'temp must be'],
  ]) {
    await check(body + ' 返回 400', async () => {
      const { response, data } = await report(body);
      assert.equal(response.status, 400);
      assert.equal(data.ok, false);
      assert.ok(data.error.startsWith(message), data.error);
      invalidResponse ??= response;
    });
  }

  await check('空 body 返回 200', async () => {
    const { response } = await report('');
    assert.equal(response.status, 200);
  });
  await check('拒绝外部 Origin 的写入、读取、SSE 和预检', async () => {
    const headers = { Origin: 'https://evil.example' };
    const cases = [
      ['/api/report', { method: 'POST', body: '{"state":"done"}' }],
      ['/api/snapshot', {}],
      ['/events', {}],
      ['/health', {}],
      ['/api/report', { method: 'OPTIONS' }],
    ];
    for (const [path, options] of cases) {
      const response = await request(path, { ...options, headers });
      try {
        assert.equal(response.status, 403, path);
        assert.equal(response.headers.get('access-control-allow-origin'), null);
      } finally {
        await response.body?.cancel();
      }
    }
    const snapshot = await request('/api/snapshot');
    assert.equal((await snapshot.json()).state, 'thinking');

    const lookalike = await request('/api/snapshot', {
      headers: { Origin: 'http://localhost.evil.example' },
    });
    assert.equal(lookalike.status, 403);
    await lookalike.body?.cancel();
  });

  await check('无 Origin、null 和 HTTP 回环来源允许访问', async () => {
    for (const origin of [undefined, 'null', 'http://127.0.0.1:9000', 'http://localhost:9000']) {
      const headers = { 'Content-Type': 'application/json' };
      if (origin !== undefined) headers.Origin = origin;
      const response = await request('/api/report', { method: 'POST', headers, body: '{}' });
      assert.equal(response.status, 200, String(origin));
      await response.json();
    }
  });

  await check('400 响应带 Access-Control-Allow-Origin: *', () => {
    assert.equal(invalidResponse?.headers.get('access-control-allow-origin'), '*');
  });
});
