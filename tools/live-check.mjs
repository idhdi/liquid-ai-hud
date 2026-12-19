// 验证 lab 的 live 模式：daemon 驱动状态/负载，以及 daemon 不可达时的回落。
// 依赖：daemon 在 17861，无头 Chrome 在 9222。
// usage: node tools/live-check.mjs [labUrl] [daemon]
import { connectCDP } from './cdp.mjs';
import { writeFileSync } from 'node:fs';

const labUrl = process.argv[2] || 'file:///D:/dsh-buliding/liquid-ai-hud/lab/index.html?live=1';
const DAEMON = (process.argv[3] || 'http://127.0.0.1:17861').replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}

const cdp = await connectCDP();
try {
  const { evaluate: evalIn, waitFor } = cdp;
  await cdp.setViewport(1920, 1080);
  async function post(body) {
    const r = await fetch(DAEMON + '/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.status;
  }
  const sceneState = () => evalIn("document.querySelector('#scene').dataset.state");
  const badgeText = () => evalIn("document.querySelector('#liveBadge').textContent");
  const liveInfo = () => evalIn("window.__lab && window.__lab.live ? ({ enabled: window.__lab.live.enabled, connected: window.__lab.live.connected, offline: window.__lab.live.offline, tps: window.__lab.live.snapshot ? window.__lab.live.snapshot.tps : null }) : null");

  // ---------- phase A: daemon up ----------
  const liveUrl = new URL(labUrl);
  liveUrl.searchParams.set('daemon', DAEMON);
  await cdp.navigate(liveUrl.href);
  await waitFor('window.__lab', 6000);
  check('lab 加载', (await evalIn('!!window.__lab')) === true);
  check('live 模式启用', (await liveInfo())?.enabled === true);

  await waitFor("document.querySelector('#liveBadge').textContent === 'live'", 4000);
  check('SSE 连上（live 徽标）', (await badgeText()) === 'live', await badgeText());

  await post({ state: 'thinking', source: 'live-check' });
  check('daemon thinking → 页面 thinking', (await waitFor("document.querySelector('#scene').dataset.state === 'thinking'", 3000)) === true);

  for (let i = 0; i < 6; i += 1) {
    await post(i === 0 ? { state: 'streaming', tokens: 16 } : { tokens: 16 });
    await sleep(350);
  }
  check(
    'token 流 → streaming + 波纹速率',
    (await waitFor("document.querySelector('#scene').dataset.state === 'streaming' && window.__lab.sim.measuredTps > 10", 3000)) === true,
    await evalIn('Math.round(window.__lab.sim.measuredTps * 10) / 10')
  );
  writeFileSync(new URL('../lab/shots/live-streaming.png', import.meta.url), await cdp.screenshot());

  await post({ state: 'done' });
  check('daemon done → 页面 done', (await waitFor("document.querySelector('#scene').dataset.state === 'done'", 2000)) === true);
  check('done 2.5s 后回 idle', (await waitFor("document.querySelector('#scene').dataset.state === 'idle'", 5000)) === true, await sceneState());

  // ---------- phase B: daemon down ----------
  const deadUrl = new URL(labUrl);
  deadUrl.searchParams.set('daemon', 'http://127.0.0.1:59999');
  await cdp.navigate(deadUrl.href);
  await waitFor('window.__lab', 6000);
  check('离线页加载', (await evalIn('!!window.__lab')) === true);
  check('daemon 不可达 → offline', (await waitFor('window.__lab.live.offline === true', 6000)) === true);
  check('离线回落 idle', (await sceneState()) === 'idle', await sceneState());
  check('徽标显示 daemon offline', (await badgeText()) === 'daemon offline', await badgeText());
  writeFileSync(new URL('../lab/shots/live-offline.png', import.meta.url), await cdp.screenshot());

  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exitCode = failed ? 1 : 0;
} finally {
  await cdp.close();
}
