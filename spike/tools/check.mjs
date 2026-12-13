// Load a URL over CDP, wait for window.__probe results, print them, screenshot.
// usage: node check.mjs <url> <out.png> [waitMs] [width] [height]
import { writeFileSync } from 'node:fs';

const port = 9222;
const url = process.argv[2];
const out = process.argv[3] || 'probe.png';
const waitMs = Number(process.argv[4] || 9000);
const width = Number(process.argv[5] || 1280);
const height = Number(process.argv[6] || 720);
if (!url) {
  console.error('usage: node check.mjs <url> <out.png> [waitMs] [width] [height]');
  process.exit(2);
}

const targetRes = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
if (!targetRes.ok) {
  console.error('create target failed', targetRes.status, await targetRes.text());
  process.exit(1);
}
const target = await targetRes.json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });

const deadline = Date.now() + waitMs;
let probe = null;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 400));
  const res = await send('Runtime.evaluate', { expression: 'window.__probe || null', returnByValue: true });
  const v = res.result.value;
  if (v) {
    probe = v;
    if (v.results && v.results.fetch && v.results.sse) break;
  }
}

await new Promise((r) => setTimeout(r, 800));
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify(probe, null, 2));

await send('Page.close').catch(() => {});
ws.close();
