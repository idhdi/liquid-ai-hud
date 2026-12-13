// 真机集成探针：临时起两个 daemon（auto / off），验证 GPU 字段与热层取温口径。
//   node server/tools/gpu-daemon-check.mjs
// 需要真实 nvidia-smi（在 DSH 沙箱外跑；沙箱内 spawn 会被拒为 EPERM）。
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const DAEMON = fileURLToPath(new URL('../daemon.mjs', import.meta.url));

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}

const sleep = (ms) => delay(ms);

async function startDaemon(port, gpuMode) {
  const child = spawn(process.execPath, [DAEMON], {
    env: { ...process.env, HUD_HOST: '127.0.0.1', HUD_PORT: String(port), HUD_GPU: gpuMode },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = 'http://127.0.0.1:' + port;

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(base + '/health');
      if (r.ok) return { child, base, getLog: () => log };
    } catch { /* 还没起来 */ }
    await sleep(100);
  }
  child.kill();
  throw new Error('daemon 未在 8s 内就绪:\n' + log);
}

async function stopDaemon(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([new Promise((r) => child.once('exit', r)), sleep(3000)]);
}

async function snap(base) {
  return (await fetch(base + '/api/snapshot')).json();
}
async function report(base, body) {
  const r = await fetch(base + '/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}

let auto = null;
let off = null;
try {
  auto = await startDaemon(17991, 'auto');
  await sleep(3500); // 等首轮 + 一轮采样

  const h = await (await fetch(auto.base + '/health')).json();
  check('auto 模式 health 带 gpu', h.gpu && h.gpu.mode === 'auto', h.gpu);

  let s = await snap(auto.base);
  const g = s.gpu || {};
  check('auto 读到真实 GPU', g.ok === true, { ok: g.ok, disabled: g.disabled, error: g.error });
  check('温度/显存在合理范围', typeof g.tempC === 'number' && g.tempC > 20 && g.tempC < 110 && g.memTotalMiB > 0, {
    name: g.name, tempC: g.tempC, utilPct: g.utilPct, memUsedMiB: g.memUsedMiB, memTotalMiB: g.memTotalMiB, powerW: g.powerW,
  });

  // 上报温度不应盖过新鲜 GPU 采样
  await report(auto.base, { temp: 80 });
  s = await snap(auto.base);
  check('GPU 采样优先于上报温度', s.tempSource === 'gpu' && s.gpu.ok && s.gpu.tempC !== 80, { tempSource: s.tempSource, temp: s.temp, gpuTemp: s.gpu.tempC });

  // 上报队列仍独立生效
  await report(auto.base, { queue: 6 });
  s = await snap(auto.base);
  check('queue 不受 GPU 采集影响', s.queue === 6, s.queue);

  await stopDaemon(auto.child);
  auto = null;

  off = await startDaemon(17992, 'off');
  s = await snap(off.base);
  check('off 模式不采集', s.gpu && s.gpu.mode === 'off' && s.gpu.ok === false && s.gpu.disabled === true, s.gpu);
  check('off 时 tempSource 为 null', s.tempSource === null, s.tempSource);

  await report(off.base, { temp: 80 });
  s = await snap(off.base);
  check('off 时回落到上报温度', s.tempSource === 'report' && s.temp === 80, { tempSource: s.tempSource, temp: s.temp });

  await stopDaemon(off.child);
  off = null;
} catch (err) {
  console.error('\n探针异常: ' + err.message);
  if (auto) console.error(auto.getLog());
  if (off) console.error(off.getLog());
  process.exitCode = 1;
} finally {
  await stopDaemon(auto && auto.child);
  await stopDaemon(off && off.child);
}

const bad = results.filter((r) => !r.ok);
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
