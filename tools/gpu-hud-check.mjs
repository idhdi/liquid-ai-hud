// 验证 HUD 的 GPU 行：真机 nvidia-smi → daemon → lab（需真实显卡）。
// 在临时端口启动 daemon 和 Chromium 浏览器，结束后清理。
//   node tools/gpu-hud-check.mjs
import { spawn, spawnSync } from 'node:child_process';
import { connectCDP } from './cdp.mjs';
import { accessSync, constants, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { pickDaemonPort, readCheckPort } from '../server/tools/check-port.mjs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const DAEMON = fileURLToPath(new URL('../server/daemon.mjs', import.meta.url));
const LAB = new URL('../lab/index.html', import.meta.url);
const SHOT = fileURLToPath(new URL('../lab/shots/live-gpu.png', import.meta.url));
function findBrowser() {
  if (process.env.HUD_CHROME_PATH) return process.env.HUD_CHROME_PATH;

  const pathEntries = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const candidates = [];
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const relative of ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']) {
      for (const root of roots) candidates.push(join(root, relative));
    }
    for (const name of ['chrome.exe', 'chromium.exe', 'msedge.exe']) {
      for (const folder of pathEntries) candidates.push(join(folder, name));
    }
  } else {
    if (process.platform === 'darwin') {
      candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    }
    for (const name of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      for (const folder of pathEntries) candidates.push(join(folder, name));
    }
  }
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch { /* 继续查找 */ }
  }
  throw new Error('找不到 Chromium 浏览器，请设置 HUD_CHROME_PATH');
}

const sleep = (ms) => delay(ms);
const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}

const kill = (child) => {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  child.kill();
};

let daemon = null;
let chrome = null;
let cdp = null;
let profile = null;

try {
  const port = await pickDaemonPort();
  const requestedCdpPort = readCheckPort('HUD_CHECK_CDP_PORT');
  const browser = findBrowser();
  const BASE = 'http://127.0.0.1:' + port;

  // ---- daemon ----
  daemon = spawn(process.execPath, [DAEMON], {
    env: { ...process.env, HUD_HOST: '127.0.0.1', HUD_PORT: String(port), HUD_GPU: 'auto' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let dlog = '';
  daemon.stdout.on('data', (d) => { dlog += d; });
  daemon.stderr.on('data', (d) => { dlog += d; });
  let daemonError;
  daemon.on('error', error => { daemonError = error; });
  const deadline = Date.now() + 8000;
  let up = false;
  while (Date.now() < deadline) {
    if (daemonError) throw daemonError;
    if (daemon.exitCode !== null) break;
    if (dlog.includes('listening on ' + BASE)) { up = true; break; }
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
  profile = mkdtempSync(join(realpathSync(tmpdir()), 'hud-gpu-check-'));
  chrome = spawn(browser, [
    '--headless=new',
    '--remote-debugging-port=' + requestedCdpPort,
    '--user-data-dir=' + profile,
    '--window-size=1920,1080',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let browserError;
  let browserLog = '';
  chrome.on('error', error => { browserError = error; });
  chrome.stderr.setEncoding('utf8').on('data', chunk => { browserLog = (browserLog + chunk).slice(-16000); });

  let cdpPort;
  const cdpDeadline = Date.now() + 12000;
  while (Date.now() < cdpDeadline) {
    if (browserError) throw browserError;
    if (chrome.exitCode !== null) break;
    const ready = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(browserLog);
    if (ready) {
      cdpPort = Number(ready[1]);
      break;
    }
    await sleep(100);
  }
  if (!cdpPort || (requestedCdpPort && requestedCdpPort !== cdpPort)) {
    throw new Error('浏览器 CDP 未就绪:\n' + browserLog);
  }

  cdp = await connectCDP(cdpPort);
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
  const model = gpu.name?.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '')
    .replace(/\s*Laptop GPU$/i, '').trim();
  check('含卡名', Boolean(model) && text?.split(' · ')[0] === model, { expected: model, hud: text });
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
  try {
    await cdp?.close();
  } finally {
    kill(chrome);
    kill(daemon);
    try {
      // Only remove the directory created by mkdtempSync for this run.
      if (profile && realpathSync(profile) === profile) {
        rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('无法清理临时浏览器配置：' + error.message);
    }
  }
}

const failed = results.filter((r) => !r).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : (process.exitCode ?? 0));

