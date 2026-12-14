import assert from 'node:assert/strict';
import { runChecks } from './check-daemon.mjs';

await runChecks(17995, async ({ check, report, request }) => {
  await check('空对象返回 200', async () => {
    const { response } = await report('{}');
    assert.equal(response.status, 200);
  });
  await check('thinking 返回 200 并更新 snapshot', async () => {
    const { response } = await report('{"state":"thinking"}');
    assert.equal(response.status, 200);
    const snapshot = await request('/api/snapshot');
    assert.equal(snapshot.status, 200);
    assert.equal((await snapshot.json()).state, 'thinking');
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
  await check('400 响应带 Access-Control-Allow-Origin: *', () => {
    assert.equal(invalidResponse?.headers.get('access-control-allow-origin'), '*');
  });
});
