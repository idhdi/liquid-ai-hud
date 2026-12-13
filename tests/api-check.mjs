import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { readReport } from '../sidecars/liquid_hud/report-body.mjs';

test('report reader over HTTP', async t => {
  const server = http.createServer((req, res) =>
    readReport(req, res, value => res.end(JSON.stringify(value))));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  for (const [name, body, status, message] of [
    ['object', '{"a":1}', 200, /^\{"a":1\}$/],
    ['array', '[]', 400, /对象/],
    ['string', '"abc"', 400, /对象/],
    ['number', '0', 400, /对象/],
    ['boolean', 'false', 400, /对象/],
    ['null', 'null', 400, /对象/],
    ['malformed', '{', 400, /JSON/],
    ['empty', '', 400, /JSON/],
    ['oversize', '{}'.padEnd(65537), 413, /65536/],
  ]) {
    await t.test(name, async () => {
      const res = await fetch(url, { method: 'POST', body,
        headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3000) });
      assert.equal(res.status, status);
      assert.match(await res.text(), message);
    });
  }
});
