// Liquid AI HUD daemon — local state / snapshot / SSE service.
//
// 本地 AI 应用通过 POST /api/report 上报；壁纸与浏览器 HUD 通过 GET /events 订阅。
// 默认监听回环地址。HTTP 请求校验 Origin，兼容本机工具和 file:// 客户端。
//
// 环境变量: HUD_HOST（默认 127.0.0.1）、HUD_PORT（默认 17861）
//           HUD_GPU / HUD_GPU_CMD / HUD_GPU_INDEX / HUD_GPU_INTERVAL（见 gpu.mjs）
import { createServer } from 'node:http';
import { createGpuSampler } from './gpu.mjs';
import { createRunLeases, runStatePriority } from './run-leases.mjs';

function failConfig(msg) {
  console.error('[hud] 配置错误: ' + msg);
  process.exit(2);
}

const HOST = (process.env.HUD_HOST || '127.0.0.1').trim();
const rawPort = process.env.HUD_PORT;
const PORT = rawPort === undefined ? 17861 : Number(rawPort);
if (!HOST) failConfig('HUD_HOST 不能为空');
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  failConfig('HUD_PORT 无效: ' + JSON.stringify(rawPort) + '（需要 1-65535 的整数）');
}

// 状态机参数（毫秒）
const IDLE_AFTER = 10_000;      // thinking 无活动 → idle
const DONE_TO_IDLE = 2_500;     // done 保持 2.5s → idle
const STALL_AFTER = 5_000;      // streaming 无 token → stalled
const STALL_TO_IDLE = 30_000;   // stalled 持续过久 → idle（防永远卡住）
const TPS_WINDOW = 3_000;       // tps 统计窗口
const HEAT_TAU = 30_000;        // 热层 EMA 时间常数
const TICK = 250;

const STATES = new Set(['idle', 'thinking', 'streaming', 'done']);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const log = (...args) => console.log(new Date().toISOString(), '[hud]', ...args);

// GPU 温度源：推理跑在独显上时，热层优先用这里的真实温度；没有新鲜值才回落到上报的 temp。
const gpu = createGpuSampler({ mode: process.env.HUD_GPU, log });

const MAX_SSE_BUFFER = 256 * 1024;
const clients = new Set();
let seq = 0;
let lastBroadcastAt = 0;
let lastTickAt = Date.now();

const st = {
  state: 'idle',
  stalled: false,
  tokensTotal: 0,
  temp: null,
  queue: 0,
  heat: 0,
  tps: 0,
  lastTokenAt: 0,
  lastActivity: Date.now(),
  doneAt: 0,
  enteredAt: Date.now(),
  booted: Date.now(),
};
const tokenWindow = []; // { t, n }
const leases = createRunLeases();

function presentation(now) {
  const { primary, activeRuns, queue } = leases.view(now);
  const useLease = primary && runStatePriority(primary.state) >= runStatePriority(st.state);
  return {
    activeRuns,
    queue: queue + st.queue,
    state: useLease ? primary.state : st.state,
    stalled: useLease ? false : st.stalled,
    since: now - (useLease ? primary.enteredAt : st.enteredAt),
  };
}

function snapshot() {
  const t = Date.now();
  const g = gpu.current();
  const gpuTemp = g.ok && typeof g.tempC === 'number' ? g.tempC : null;
  const { state, stalled, queue, since, activeRuns } = presentation(t);
  return {
    seq: ++seq,
    ts: t,
    state,
    stalled,
    tps: Math.round(st.tps * 10) / 10,
    tokensTotal: st.tokensTotal,
    temp: st.temp,
    tempSource: gpuTemp !== null ? 'gpu' : st.temp !== null ? 'report' : null,
    gpu: g,
    queue,
    heat: Math.round(st.heat * 1000) / 1000,
    since,
    uptime: t - st.booted,
    activeRuns,
  };
}

function dropClient(res, why) {
  if (!clients.delete(res)) return;
  log('sse drop, clients=' + clients.size + ' (' + why + ')');
}

function writeSse(res, msg) {
  if (!res.write(msg) && res.writableLength > MAX_SSE_BUFFER) {
    dropClient(res, 'slow');
    res.destroy();
  }
}

function broadcast() {
  lastBroadcastAt = Date.now();
  const msg = 'event: snapshot\ndata: ' + JSON.stringify(snapshot()) + '\n\n';
  for (const res of clients) {
    if (res.destroyed || res.writableEnded) {
      dropClient(res, 'dead');
      continue;
    }
    writeSse(res, msg);
  }
}

function setState(next, reason) {
  const changed = st.state !== next || st.stalled;
  if (st.state !== next) {
    st.state = next;
    st.enteredAt = Date.now();
  }
  st.stalled = false;
  st.doneAt = next === 'done' ? Date.now() : 0;
  if (next === 'idle') { st.tps = 0; st.lastTokenAt = 0; }
  if (changed) {
    log('state=' + next + (reason ? ' (' + reason + ')' : ''));
    return true;
  }
  return false;
}

function applyReport(body) {
  const now = Date.now();
  if (Object.hasOwn(body, 'producerId') || Object.hasOwn(body, 'runId')) {
    const result = leases.report(body, now);
    if (!result.ok) return result;
    if (result.accepted) {
      st.tokensTotal += result.delta;
      if (result.rateDelta > 0) tokenWindow.push({ t: now, n: result.rateDelta });
      if (result.changed) broadcast();
    }
    return { ok: true, accepted: result.accepted, snapshot: snapshot() };
  }

  if (body.state !== undefined && body.state !== null) {
    if (typeof body.state !== 'string' || !STATES.has(body.state)) {
      return { ok: false, error: 'state must be one of idle|thinking|streaming|done' };
    }
  }
  if (body.tokens !== undefined && body.tokens !== null) {
    if (typeof body.tokens !== 'number' || !Number.isFinite(body.tokens) || body.tokens < 0 || body.tokens > 1_000_000) {
      return { ok: false, error: 'tokens must be a number in [0, 1e6]' };
    }
  }
  if (body.temp !== undefined && body.temp !== null) {
    if (typeof body.temp !== 'number' || !Number.isFinite(body.temp) || body.temp < 0 || body.temp > 150) {
      return { ok: false, error: 'temp must be a number in [0, 150]' };
    }
  }
  if (body.queue !== undefined && body.queue !== null) {
    if (typeof body.queue !== 'number' || !Number.isFinite(body.queue) || body.queue < 0 || body.queue > 64) {
      return { ok: false, error: 'queue must be a number in [0, 64]' };
    }
  }

  let changed = false;

  if (typeof body.state === 'string' && STATES.has(body.state)) {
    changed = setState(body.state, (body.source ? body.source + ': ' : '') + 'report') || changed;
  }
  if (typeof body.tokens === 'number' && body.tokens > 0) {
    const n = Math.round(body.tokens);
    st.tokensTotal += n;
    tokenWindow.push({ t: now, n });
    st.lastTokenAt = now;
    st.lastActivity = now;
    if (st.state !== 'streaming') {
      changed = setState('streaming', 'tokens') || changed;
    } else if (st.stalled) {
      st.stalled = false;
      log('stalled cleared by tokens');
      changed = true;
    }
  }
  if (typeof body.temp === 'number') st.temp = Math.round(clamp(body.temp, 0, 150) * 10) / 10;
  if (typeof body.queue === 'number') st.queue = Math.round(clamp(body.queue, 0, 64));
  if (body.state !== undefined || (typeof body.tokens === 'number' && body.tokens > 0)) {
    st.lastActivity = now;
  }

  if (changed) broadcast();
  return { ok: true, snapshot: snapshot() };
}

function tick() {
  const t = Date.now();
  leases.prune(t);
  while (tokenWindow.length && t - tokenWindow[0].t > TPS_WINDOW) tokenWindow.shift();
  const sum = tokenWindow.reduce((a, b) => a + b.n, 0);
  st.tps = sum === 0 ? 0 : (sum / TPS_WINDOW) * 1000;

  // 热层温度：GPU 采样新鲜时用 GPU 的，否则用上报值
  const g = gpu.current();
  const tempForHeat = g.ok && typeof g.tempC === 'number' ? g.tempC : st.temp;
  const tempNorm = tempForHeat === null ? 0 : clamp((tempForHeat - 50) / 35, 0, 1);
  const queueNorm = clamp((st.queue + leases.view(t).queue) / 8, 0, 1);
  const target = Math.min(1, tempNorm * 0.7 + queueNorm * 0.3);
  const dt = Math.min(1000, t - lastTickAt);
  lastTickAt = t;
  st.heat += (target - st.heat) * (1 - Math.exp(-dt / HEAT_TAU));

  let changed = false;
  if (st.state === 'done' && st.doneAt && t - st.doneAt > DONE_TO_IDLE) {
    changed = setState('idle', 'done→idle') || changed;
  }
  if (st.state === 'streaming' && !st.stalled) {
    const last = st.lastTokenAt || st.enteredAt;
    if (t - last > STALL_AFTER) {
      st.stalled = true;
      log('stalled');
      changed = true;
    }
  }
  if (st.state === 'streaming' && st.stalled) {
    const last = st.lastTokenAt || st.enteredAt;
    if (t - last > STALL_TO_IDLE) {
      changed = setState('idle', 'stall timeout') || changed;
    }
  }
  if (!st.stalled && st.state === 'thinking' && t - st.lastActivity > IDLE_AFTER) {
    changed = setState('idle', 'idle timeout') || changed;
  }

  if (changed || t - lastBroadcastAt >= 1000) broadcast();
}

// ---- HTTP ----

function isAllowedOrigin(origin) {
  if (origin === undefined || origin === 'null') return true;
  const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::([0-9]{1,5}))?$/.exec(origin);
  return loopback !== null && (loopback[1] === undefined || Number(loopback[1]) <= 65535);
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJson(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
}

const MAX_BODY = 64 * 1024;

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });

    function rejectTooLarge() {
      settled = true;
      chunks.length = 0;
      req.resume();
      reject(Object.assign(new Error('body too large'), { statusCode: 413 }));
    }

    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      return rejectTooLarge();
    }

    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > limit) return rejectTooLarge();
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

const server = createServer((req, res) => {
  res.setHeader('Vary', 'Origin');
  if (!isAllowedOrigin(req.headers.origin)) {
    req.resume();
    return sendJson(res, 403, { ok: false, error: 'origin not allowed' });
  }
  cors(res);

  const url = new URL(req.url, 'http://local');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    const g = gpu.current();
    const { state, activeRuns } = presentation(Date.now());
    return sendJson(res, 200, {
      ok: true,
      state,
      activeRuns,
      uptime: Date.now() - st.booted,
      sseClients: clients.size,
      gpu: { mode: g.mode, ok: g.ok, disabled: g.disabled },
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/snapshot') {
    return sendJson(res, 200, snapshot());
  }

  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    res.write('event: init\ndata: ' + JSON.stringify(snapshot()) + '\n\n');
    clients.add(res);
    log('sse open, clients=' + clients.size);
    const hb = setInterval(() => {
      if (res.destroyed || res.writableEnded) {
        clearInterval(hb);
        return dropClient(res, 'dead');
      }
      writeSse(res, ': hb ' + Date.now() + '\n\n');
    }, 15_000);
    res.once('close', () => { clearInterval(hb); dropClient(res, 'close'); });
    res.on('error', () => { clearInterval(hb); dropClient(res, 'error'); });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/report') {
    readBody(req).then((raw) => {
      let body = null;
      try { body = raw.trim() === '' ? {} : JSON.parse(raw); }
      catch { return sendJson(res, 400, { ok: false, error: 'invalid JSON' }); }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { ok: false, error: 'body must be a JSON object' });
      }
      const result = applyReport(body);
      sendJson(res, result.ok ? 200 : (result.status ?? 400), result);
    }).catch((err) => {
      if (err.statusCode === 413) {
        res.writeHead(413, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          Connection: 'close',
        });
        return res.end(JSON.stringify({ ok: false, error: 'body too large', limit: MAX_BODY }));
      }
      if (!res.headersSent) sendJson(res, 400, { ok: false, error: err.message || 'bad request' });
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'not found' });
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error('[hud] 启动失败: 端口 ' + PORT + ' 已被占用（换 HUD_PORT，或先停掉占用进程）');
    process.exit(2);
  }
  console.error('[hud] 服务器错误: ' + (err && (err.stack || err.message) || err));
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  log('listening on http://' + HOST + ':' + PORT + (gpu.mode === 'off' ? ' (gpu off)' : ''));
  gpu.start();
});

const timer = setInterval(tick, TICK);

function shutdown(code = 0) {
  clearInterval(timer);
  gpu.stop();
  for (const res of clients) { try { res.end(); } catch { /* ignore */ } }
  clients.clear();
  const done = () => process.exit(code);
  server.close(done);
  setTimeout(done, 500).unref();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

process.on('uncaughtException', (err) => {
  console.error('[hud] 未捕获异常: ' + (err && (err.stack || err.message) || err));
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('[hud] 未处理的 Promise 拒绝: ' + (reason && (reason.stack || reason.message) || reason));
  process.exit(1);
});
