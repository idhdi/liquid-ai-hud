import { setTimeout as sleep } from 'node:timers/promises';

// Each session owns one new tab. Never close the browser or other tabs.
export async function connectCDP(port = 9222) {
  const base = `http://127.0.0.1:${port}/json`;
  const response = await fetch(base + '/new?about:blank', {
    method: 'PUT', signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('CDP target: HTTP ' + response.status);
  const target = await response.json();
  const pending = new Map();
  let ws;
  let seq = 0;
  let closed = false;

  function failAll(error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) throw new Error('CDP disconnected');
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      pending.set(id, { resolve, reject });
    });
  }

  async function evaluate(expression) {
    const { result } = await send('Runtime.evaluate', { expression, returnByValue: true });
    return result?.value;
  }

  async function waitFor(expression, timeout = 4000, step = 150) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = await evaluate(expression);
      if (value) return value;
      await sleep(step);
    }
    return null;
  }

  async function close() {
    if (closed) return;
    closed = true;
    failAll(new Error('CDP session closed'));
    ws?.close();
    await fetch(base + '/close/' + target.id, { signal: AbortSignal.timeout(2000) })
      .catch(() => {});
  }

  try {
    ws = new WebSocket(target.webSocketDebuggerUrl);
    ws.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (error) request.reject(new Error(JSON.stringify(error)));
      else request.resolve(result);
    });
    ws.addEventListener('close', () => failAll(new Error('CDP disconnected')));
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true });
    });
    await send('Page.enable');
    await send('Runtime.enable');
  } catch (error) {
    await close();
    throw error;
  }

  return {
    send, evaluate, waitFor, close,
    navigate: url => send('Page.navigate', { url }),
    setViewport: (width, height) => send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    }),
    async screenshot(options = {}) {
      const { data } = await send('Page.captureScreenshot', { format: 'png', ...options });
      return Buffer.from(data, 'base64');
    },
  };
}
