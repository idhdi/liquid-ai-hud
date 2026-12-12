import http from 'node:http';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readReport } from './report-body.mjs';

test('report validation and byte boundaries', async (t) => {
  let accepted = 0;
  const server = http.createServer((req, res) => readReport(req, res, (value) => {
    accepted++;
    res.end(JSON.stringify(value));
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  function post(body, chunked = false) {
    return new Promise((resolve, reject) => {
      const req = http.request({host:'127.0.0.1', port:server.address().port, method:'POST', agent:false}, res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', part => text += part);
        res.on('end', () => resolve([res.statusCode, text]));
      });
      req.on('error', reject);
      req.setTimeout(5000, () => req.destroy(new Error('timeout')));
      if (chunked) {
        for (let i = 0; i < body.length; i += 8192) req.write(body.slice(i, i + 8192));
        req.end();
      } else req.end(body);
    });
  }
  for (const body of ['[]', '"text"', '42', 'true', 'false', 'null']) {
    const [status, text] = await post(body);
    assert.equal(status, 400);
    assert.match(text, /对象/);
  }
  for (const body of ['', '{', Buffer.from([255])]) assert.equal((await post(body))[0], 400);
  const json = '{"值":1}';
  const padded = n => json + ' '.repeat(n - Buffer.byteLength(json));
  for (const chunked of [true, false]) {
    assert.deepEqual(await post(padded(65536), chunked), [200, json]);
    for (const size of [65537, 1048576]) assert.equal((await post(padded(size), chunked))[0], 413);
    await assert.rejects(post(padded(1048577), chunked), {code:/^(ECONNRESET|EPIPE|ECONNABORTED)$/});
  }
  assert.deepEqual(await post('{}'), [200, '{}']);
  assert.equal(accepted, 3);
});
