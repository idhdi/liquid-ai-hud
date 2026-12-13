// 验证 HUD 的 GPU 行：真机 nvidia-smi → daemon → lab（需真实显卡）。
// 自己起临时 daemon（17993）和无头 Chrome（9233），结束后清理。
//   node tools/gpu-hud-check.mjs
import { spawn, spawnSync } from 'node:child_process';
import { connectCDP } from './cdp.mjs';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DAEMON = fileURLToPath(new URL('../server/daemon.mjs', import.meta.url));
const LAB = new URL('../lab/index.html', import.meta.url);
const SHOT = fileURLToPath(new URL('../lab/shots/live-gpu.png', import.meta.url));
const CHROME = process.env.HUD_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const sleep = (ms) => delay(ms);
const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}

const kill = (child) => {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  child.kill();
};

let daemon = null;
let chrome = null;
let cdp = null;

try {
  // ---- daemon ----
  daemon = spawn(process.execPath, [DAEMON], {
    env: { ...process.env, HUD_HOST: '127.0.0.1', HUD_PORT: '17993', HUD_GPU: 'auto' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let dlog = '';
  daemon.stdout.on('data', (d) => { dlog += d; });
  daemon.stderr.on('data', (d) => { dlog += d; });
  const BASE = 'http://127.0.0.1:17993';
  const deadline = Date.now() + 8000;
  let up = false;
  while (Date.now() < deadline) {
    try { if ((await fetch(BASE + '/health')).ok) { up = true; break; } } catch { /* wait */ }
    await sleep(100);
  }
  if (!up) throw new Error('daemon 未就绪:\n' + dlog);

  // nvidia-smi 首轮采样是异步的：/health 就绪时 gpu 可能还是 false，最多等 6s
  let gpu = null;
  const gpuDeadline = Date.now() + 6000;
  while (Date.now() < gpuDeadline) {
    try { gpu = (await (await fetch(BASE + '/api/snapshot')).json()).gpu; } catch { gpu = null; }
    if (gpu && gpu.ok === true) break;
    await sleep(200);
  }
  check('daemon 采到 GPU', gpu && gpu.ok === true,
    gpu && { name: gpu.name, tempC: gpu.tempC, error: gpu.error, disabled: gpu.disabled });
  if (!gpu || gpu.ok !== true) {
    throw new Error('没有新鲜 GPU 采样: ' + JSON.stringify({ error: gpu?.error, disabled: gpu?.disabled }));
  }

  // ---- chrome ----
  const profile = join(tmpdir(), 'hud-gpu-check-' + Date.now());
  chrome = spawn(CHROME, [
    '--headless=new',
    '--remote-debugging-port=9233',
    '--user-data-dir=' + profile,
    '--window-size=1920,1080',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  const cdpDeadline = Date.now() + 12000;
  while (Date.now() < cdpDeadline) {
    try { if ((await fetch('http://127.0.0.1:9233/json/version')).ok) break; } catch { /* wait */ }
    await sleep(200);
  }

  cdp = await connectCDP(9233);
  const { evaluate: evalIn, waitFor } = cdp;
  await cdp.setViewport(1920, 1080);

  const url = new URL(LAB.href);
  url.searchParams.set('live', '1');
  url.searchParams.set('daemon', BASE);
  await cdp.navigate(url.href);
  await waitFor('window.__lab', 6000);
  check('lab 加载', (await evalIn('!!window.__lab')) === true);

  const visible = await waitFor("!document.querySelector('#gpuLine').hidden && document.querySelector('#gpuLine').textContent.length > 0", 6000);
  const text = await evalIn("document.querySelector('#gpuLine').textContent");
  check('GPU 行显示', visible === true, text);
  check('含卡名', /RTX 5050/.test(text || ''), text);
  check('含温度与显存', /°C/.test(text || '') && /MiB/.test(text || ''), text);
  const hudTemp = Number(await evalIn("document.querySelector('#tempOut').textContent"));
  const fresh = (await (await fetch(BASE + '/api/snapshot')).json()).gpu;
  check('温度取的是 GPU 采样', Math.abs(hudTemp - fresh.tempC) <= 2, { gpuTemp: fresh.tempC, hudTemp });
  check('live 下滑块只读', (await evalIn("document.querySelector('#temp').disabled")) === true);

  writeFileSync(SHOT, await cdp.screenshot());
} catch (err) {
  console.error('\n检查异常: ' + err.message);
  process.exitCode = 1;
} finally {
  await cdp?.close();
  kill(chrome);
  kill(daemon);
}

const failed = results.filter((r) => !r).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : (process.exitCode ?? 0));

