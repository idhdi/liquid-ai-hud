// GPU 采集器测试：注入假 run，不依赖显卡。
//   node server/tools/gpu-check.mjs          单元（解析 / 新鲜度 / 失败关闭 / off）
//   node server/tools/gpu-check.mjs --real   额外跑一次真实 nvidia-smi
import { parseSmi, createGpuSampler } from '../gpu.mjs';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LINE = '45, 0, 0, 8151, 4.22, NVIDIA GeForce RTX 5050 Laptop GPU';

// ---- 解析 ----
const p = parseSmi(LINE + '\n');
check('解析正常输出', p && p.tempC === 45 && p.utilPct === 0 && p.memTotalMiB === 8151 && p.powerW === 4.22, p);
check('解析出卡名', p && p.name === 'NVIDIA GeForce RTX 5050 Laptop GPU', p && p.name);

const na = parseSmi('N/A, N/A, N/A, N/A, N/A, GPU');
check('全 N/A 视为无数据', na === null, na);

const noisy = parseSmi('Warning: driver mismatch\n' + LINE);
check('跳过警告行', noisy && noisy.tempC === 45);

check('格式不对返回 null', parseSmi('hello') === null && parseSmi('') === null);

// ---- 采样器 ----
let calls = 0;
function stubSampler(opts = {}) {
  return createGpuSampler({
    mode: 'auto',
    intervalMs: 1000,
    run: (args, cb) => {
      calls += 1;
      if (opts.onRun) { opts.onRun(cb, args); return; }
      cb(null, LINE);
    },
    ...opts.sampler,
  });
}

const s1 = stubSampler();
s1.start();
await sleep(30);
let cur = s1.current();
check('采到值后 ok', cur.ok === true && cur.tempC === 45 && cur.mode === 'auto', { ok: cur.ok, tempC: cur.tempC });
s1.stop();

const s2 = stubSampler({ sampler: { staleMs: 60 } });
s2.start();
await sleep(30);
const fresh = s2.current().ok;
await sleep(120);
cur = s2.current();
check('超过 staleMs 后 ok=false 且不带旧数', fresh === true && cur.ok === false && cur.tempC === null, { fresh, ok: cur.ok, ageMs: cur.ageMs });
s2.stop();

let failCount = 0;
const s3 = createGpuSampler({
  mode: 'auto',
  intervalMs: 1000,
  run: (args, cb) => { failCount += 1; cb(new Error('boom')); },
});
s3.start();
s3.stop();
for (let i = 0; i < 5; i += 1) s3.pollOnce();
cur = s3.current();
check('连续 5 次失败后关闭', cur.disabled === true && cur.ok === false && failCount >= 5, { disabled: cur.disabled, failCount });

const s4 = createGpuSampler({
  mode: 'auto',
  intervalMs: 1000,
  run: (args, cb) => cb(Object.assign(new Error('spawn nvidia-smi ENOENT'), { code: 'ENOENT' })),
});
s4.pollOnce();
cur = s4.current();
check('找不到 nvidia-smi 时关闭并留原因', cur.disabled === true && /nvidia-smi/.test(cur.error || ''), cur.error);

let n = 0;
const s5 = createGpuSampler({
  mode: 'auto',
  intervalMs: 1000,
  run: (args, cb) => {
    n += 1;
    if (n < 3) cb(new Error('transient'));
    else cb(null, LINE);
  },
});
for (let i = 0; i < 3; i += 1) s5.pollOnce();
check('瞬时失败后可恢复', s5.current().ok === true, { calls: n });

let offCalls = 0;
const s6 = createGpuSampler({ mode: 'off', run: () => { offCalls += 1; } });
s6.start();
await sleep(20);
cur = s6.current();
check('off 不采样且 ok=false', offCalls === 0 && cur.disabled === true && cur.ok === false, { offCalls, disabled: cur.disabled });
s6.stop();

const s7 = createGpuSampler({
  mode: 'auto',
  intervalMs: 1000,
  run: () => { throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }); },
});
let threw = false;
try {
  s7.start();
  for (let i = 0; i < 5; i += 1) s7.pollOnce();
} catch {
  threw = true;
}
s7.stop();
cur = s7.current();
check('run 同步抛错不掀翻 daemon', threw === false && cur.disabled === true && /EPERM/.test(cur.error || ''), { threw, error: cur.error });

// ---- 真机（可选） ----
const failed = results.filter((r) => !r.ok);
if (process.argv.includes('--real')) {
  const real = createGpuSampler({ mode: 'auto' });
  real.start();
  const deadline = Date.now() + 6000;
  while (!real.current().ok && Date.now() < deadline) await sleep(200);
  const g = real.current();
  real.stop();
  check(
    '真机读到 nvidia-smi',
    g.ok && typeof g.tempC === 'number' && g.tempC > 20 && g.tempC < 110 && g.memTotalMiB > 0,
    { name: g.name, tempC: g.tempC, utilPct: g.utilPct, memUsedMiB: g.memUsedMiB, memTotalMiB: g.memTotalMiB, powerW: g.powerW }
  );
}

const bad = results.filter((r) => !r.ok);
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
