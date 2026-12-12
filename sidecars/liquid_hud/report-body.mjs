const SOFT_LIMIT = 64 * 1024;
const HARD_LIMIT = 1024 * 1024;

// The caller owns the success response and any report processing.
export function readReport(req, res, onObject) {
  let bytes = 0;
  let chunks = [];
  req.on('error', () => {
    chunks = null;
    req.destroy();
  });
  req.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > SOFT_LIMIT) chunks = null;
    if (bytes > HARD_LIMIT) {
      req.destroy();
      return;
    }
    if (chunks) chunks.push(chunk);
  });
  req.on('end', () => {
    if (!req.complete || req.destroyed) return;
    if (!chunks) return reject(413, '请求体超过 64 KiB（65536 字节）。');
    let value;
    try {
      const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes));
      value = JSON.parse(json);
    } catch {
      return reject(400, '请求体必须是有效的 UTF-8 JSON。');
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return reject(400, '上报的 JSON 顶层必须是对象。');
    }
    onObject(value);
  });

  function reject(status, message) {
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(message);
  }
}
