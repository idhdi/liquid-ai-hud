// DSH × Wallpaper Engine fetch/SSE spike daemon
// 1) 给壁纸提供 CORS 友好的 /state 与 SSE /events
// 2) 把壁纸回传的诊断写进 reports.jsonl（证明壁纸真的连上了）
// 用法: node daemon.mjs   (PORT 环境变量可换端口)
import { createServer } from 'node:http';
import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 17923);
const root = path.dirname(fileURLToPath(import.meta.url));
const reportPath = path.join(root, 'reports.jsonl');
mkdirSync(root, { recursive: true });

const started = Date.now();
const CYCLE = 12000;
const clients = new Set();
let seq = 0;

function sample() {
  const t = (Date.now() - started) % CYCLE;
  if (t < 3000) return { state: 'idle', tps: 0, temp: 46, queue: 0 };
  if (t < 6000) return { state: 'thinking', tps: 0, temp: 49, queue: 1 };
  if (t < 10500) {
    return { state: 'streaming', tps: 16 + Math.round(12 * Math.abs(Math.sin(t / 700))), temp: 63, queue: 2 };
  }
  return { state: 'done', tps: 0, temp: 55, queue: 0 };
}

function frame() {
  seq += 1;
  return { seq, ts: Date.now(), ...sample() };
}

function broadcast() {
  const msg = 'event: state\ndata: ' + JSON.stringify(frame()) + '\n\n';
  for (const res of clients) {
    try { res.write(msg); } catch { clients.delete(res); }
  }
}
const timer = setInterval(broadcast, 1000);

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Cache-Control', 'no-store');
}

function readReports() {
  if (!existsSync(reportPath)) return [];
  return readFileSync(reportPath, 'utf8').trim().split('\n').filter(Boolean).slice(-20).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'GET' && url.pathname === '/state') {
    cors(res);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(frame()));
  }

  if (req.method === 'GET' && url.pathname === '/events') {
    cors(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    res.write('event: init\ndata: ' + JSON.stringify(frame()) + '\n\n');
    clients.add(res);
    const hb = setInterval(() => { try { res.write(': hb ' + Date.now() + '\n\n'); } catch { /* ignore */ } }, 5000);
    req.on('close', () => { clearInterval(hb); clients.delete(res); });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/report') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 128 * 1024) { req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = JSON.parse(raw); } catch { json = { unparsed: raw.slice(0, 2000) }; }
      const rec = {
        at: new Date().toISOString(),
        origin: req.headers.origin === undefined ? null : req.headers.origin,
        ua: req.headers['user-agent'] || null,
        contentType: req.headers['content-type'] || null,
        json,
      };
      appendFileSync(reportPath, JSON.stringify(rec) + '\n');
      const r = (json && json.results) || {};
      const f = r.fetch, s = r.sse;
      console.log('[report] ' + rec.at + '  origin=' + rec.origin + '  fetch=' + (f ? f.ok : '?') + '  sse=' + (s ? s.ok : '?') + '  ua=' + rec.ua);
      cors(res);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end('{"ok":true}');
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/reports') {
    cors(res);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ count: readReports().length, reports: readReports() }, null, 2));
  }

  if (req.method === 'GET' && url.pathname === '/') {
    cors(res);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('DSH spike daemon\n' + 'state:   /state\n' + 'events:  /events\n' + 'reports: /reports\n' + 'listen:  http://' + HOST + ':' + PORT + '\n');
  }

  cors(res);
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

server.listen(PORT, HOST, () => {
  console.log('[daemon] http://' + HOST + ':' + PORT + '  (Ctrl+C 停止)');
});

process.on('SIGINT', () => {
  clearInterval(timer);
  server.close();
  process.exit(0);
});
