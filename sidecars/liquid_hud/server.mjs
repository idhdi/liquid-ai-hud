import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { createSseClients } from '../../server/sse.mjs';

function fatalError(event, reason) {
  try {
    // Write synchronously so an immediate exit cannot truncate piped stderr.
    fs.writeSync(2, `[Liquid AI HUD] ${event}: ${inspect(reason, { customInspect: false })}\n`);
  } finally {
    process.exit(1);
  }
}

process.on('uncaughtException', (err) => fatalError('uncaughtException', err));
process.on('unhandledRejection', (reason) => fatalError('unhandledRejection', reason));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.join(__dirname, 'web');
const HOST = '127.0.0.1';
if (process.env.HUD_HOST !== undefined && process.env.HUD_HOST !== HOST) {
  console.error(`[Liquid AI HUD] HUD_HOST 仅支持本机地址 ${HOST}。`);
  process.exit(2);
}
const DEFAULT_PORT = 4173;

const portKey = process.env.HUD_PORT === undefined ? 'PORT' : 'HUD_PORT';
const rawPort = process.env[portKey] ?? String(DEFAULT_PORT);
const PORT = Number(rawPort);
// The host can request an ephemeral port with PORT=0.
const minPort = portKey === 'HUD_PORT' ? 1 : 0;
if (!/^[0-9]+$/.test(rawPort) || PORT < minPort || PORT > 65535) {
  console.error(`[Liquid AI HUD] ${portKey} 必须是 ${minPort} 到 65535 的十进制整数。`);
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    ...headers,
  });
  res.end(body);
}

/** Resolve a URL pathname inside WEB_ROOT; return null when it escapes. */
function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded.replace(/^[/\\]+/, '');
  const target = path.resolve(WEB_ROOT, relative);
  if (target !== WEB_ROOT && !target.startsWith(WEB_ROOT + path.sep)) return null;
  return target;
}

const streams = createSseClients();
const heartbeat = setInterval(streams.heartbeat, 15000);
heartbeat.unref();

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
  }

  let pathname;
  try {
    // Use URL parsing so query strings and hashes never reach the filesystem.
    pathname = new URL(req.url || '/', `http://${HOST}`).pathname;
  } catch {
    return send(res, 400, 'Bad Request');
  }
  if (pathname === '/health') {
    return send(res, 200, JSON.stringify({ ok: true, sseClients: streams.size }), {
      'Content-Type': 'application/json; charset=utf-8',
    });
  }
  if (pathname === '/events') {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    });
    if (method === 'HEAD') return res.end();
    return streams.add(res);
  }
  if (pathname.endsWith('/')) pathname += 'index.html';

  const filePath = resolveFile(pathname);
  if (!filePath) return send(res, 403, 'Forbidden');

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return send(res, 404, 'Not Found');

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
    });
    if (method === 'HEAD') return res.end();
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  });
});

let started = false;
function failServer(err) {
  const messages = {
    EADDRINUSE: `端口 ${PORT} 已被占用，请关闭占用它的程序或更换端口。`,
    EACCES: `没有权限监听 ${HOST}:${PORT}，请检查权限或更换端口。`,
    EADDRNOTAVAIL: `本机地址 ${HOST} 不可用，请检查本机回环网络配置。`,
  };
  console.error(`[Liquid AI HUD] ${messages[err.code] ?? err.message}`);
  process.exit(started ? 1 : 2);
}

server.on('error', failServer);
try {
  server.listen(PORT, HOST, () => {
    started = true;
    const { port } = server.address();
    console.log(`[Liquid AI HUD] Running at http://${HOST}:${port}`);
  });
} catch (err) {
  failServer(err);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    clearInterval(heartbeat);
    streams.close();
    server.close(() => process.exit(0));
  });
}
