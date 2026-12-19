// 端到端冒烟：驱动 daemon 的完整状态序列，并从 SSE 侧验证。
// 用法: node server/tools/fake.mjs   (BASE 环境变量可换地址)
const BASE = process.env.BASE || 'http://127.0.0.1:17861';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}

// ---- SSE 订阅 ----
const seen = [];
const ac = new AbortController();
const sseRes = await fetch(BASE + '/events', {
  headers: { Accept: 'text/event-stream' },
  signal: ac.signal,
});
if (!sseRes.ok) {
  console.error('SSE 连接失败: ' + sseRes.status);
  process.exit(1);
}
console.log('SSE content-type: ' + sseRes.headers.get('content-type'));
check('SSE 响应带 CORS', sseRes.headers.get('access-control-allow-origin') === '*');

const reader = sseRes.body.getReader();
const dec = new TextDecoder();
let buf = '';
(async () => {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        for (const line of chunk.split('\n')) {
          if (line.startsWith('data: ')) {
            try { seen.push(JSON.parse(line.slice(6))); } catch { /* 忽略半包 */ }
          }
        }
      }
    }
  } catch { /* abort */ }
})();

async function report(body) {
  const r = await fetch(BASE + '/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'null' },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
async function snap(signal) {
  const r = await fetch(BASE + '/api/snapshot', { signal, headers: { Origin: 'null' } });
  return r.json();
}

// 同一个截止时间覆盖轮询、请求和响应体读取。
async function waitForSnapshot(matches, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  const signal = AbortSignal.timeout(timeoutMs);
  let last;
  while (performance.now() < deadline) {
    try {
      last = await snap(signal);
    } catch (error) {
      if (!signal.aborted) throw error;
      break;
    }
    if (matches(last)) return last;
    await sleep(Math.min(100, Math.max(0, deadline - performance.now())));
  }
  console.error('等待状态超时', { timeoutMs, state: last?.state, stalled: last?.stalled });
  return last ?? {};
}

// ---- 驱动 ----
const health = await fetch(BASE + '/health');
check('daemon 可达', health.ok);
if (!health.ok) { ac.abort(); process.exit(1); }

await report({ state: 'thinking', source: 'fake' });
const initial = await waitForSnapshot(x => x.state === 'thinking', 2000);
check('thinking 上报生效', initial.state === 'thinking');

// 6 × 16 tokens，按 daemon 的 3 秒窗口统计约 32 tokens/s。
for (let i = 0; i < 6; i += 1) {
  await report(i === 0 ? { state: 'streaming', tokens: 16 } : { tokens: 16 });
  if (i < 5) await sleep(100);
}
let s = await waitForSnapshot(x => x.state === 'streaming' && x.tps > 20, 2000);
check('显式上报进入 streaming', s.state === 'streaming', s.state);
check('tps 落在合理区间', s.tps > 20 && s.tps < 70, s.tps);

// 停 token，等过 5s 的 stalled 阈值
const sawStall = () => seen.some(x => x.stalled === true);
s = await waitForSnapshot(x => x.state === 'streaming' && x.stalled === true && sawStall(), 8000);
check('5s 无 token → stalled', s.state === 'streaming' && s.stalled === true, { state: s.state, stalled: s.stalled });
check('SSE 侧观察到 stalled', sawStall());

// 恢复一个 chunk
await report({ tokens: 8 });
s = await waitForSnapshot(x => x.stalled === false, 2000);
check('恢复 token 后解冻', s.stalled === false, s.stalled);

// done → 2.5s 自动回 idle
await report({ state: 'done', source: 'fake' });
await sleep(500);
check('done 保持', (await snap()).state === 'done');
s = await waitForSnapshot(x => x.state === 'idle', 5000);
check('done 2.5s 后回 idle', s.state === 'idle', { state: s.state, stalled: s.stalled });

// thinking 无后续活动 → 10s 自动 idle（防止应用崩溃后永远停在思考态）
const thinking = await report({ state: 'thinking' });
if (thinking.body.snapshot?.state !== 'thinking') throw new Error('未进入 thinking');
s = await waitForSnapshot(x => x.state === 'idle', 15_000);
check('thinking 10s 无活动 → idle', s.state === 'idle', s.state);

// 校验：请求侧
const bogus = await report({ state: 'bogus' });
check('非法状态被拒绝', bogus.status === 400);
const opt = await fetch(BASE + '/api/snapshot', {
  method: 'OPTIONS',
  headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' },
});
check('CORS 预检 204 + *', opt.status === 204 && opt.headers.get('access-control-allow-origin') === '*', opt.status);

ac.abort();
const failed = results.filter((r) => !r.ok);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' 通过');
process.exit(failed.length ? 1 : 0);
