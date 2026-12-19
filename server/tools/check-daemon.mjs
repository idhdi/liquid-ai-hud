import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { pickDaemonPort } from './check-port.mjs';

const daemonPath = fileURLToPath(new URL('../daemon.mjs', import.meta.url));

async function within(promise, ms, message) {
  return Promise.race([
    promise,
    delay(ms, undefined, { ref: false }).then(() => { throw new Error(message); }),
  ]);
}

export async function runChecks(suite, { preload } = {}) {
  const children = [];
  let port;
  let base;
  let passed = 0;
  let total = 0;
  let failed = false;

  function spawnDaemon(portValue = port, envOverrides = {}) {
    const args = preload ? ['--import', preload, daemonPath] : [daemonPath];
    const child = spawn(process.execPath, args, {
      env: { ...process.env, HUD_HOST: '127.0.0.1', HUD_PORT: String(portValue), HUD_GPU: 'off', ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    let spawnError;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', chunk => { output += chunk; });
    }
    child.once('error', error => { spawnError = error; });
    const closed = new Promise(resolve => child.once('close', code => {
      resolve({ code, output, spawnError });
    }));
    children.push({ child, closed });
    return { child, closed, get output() { return output; }, get spawnError() { return spawnError; } };
  }

  async function startDaemon() {
    const daemon = spawnDaemon();
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (daemon.spawnError) throw daemon.spawnError;
      if (daemon.child.exitCode !== null || daemon.child.signalCode !== null) break;
      if (daemon.output.includes('listening on ' + base)) return daemon;
      await delay(50);
    }
    throw new Error('daemon 未就绪\n' + daemon.output);
  }

  async function exitResult(daemon) {
    const result = await within(daemon.closed, 5000, 'daemon 未在 5 秒内退出');
    if (result.spawnError) throw result.spawnError;
    return result;
  }

  function request(path, options = {}) {
    return fetch(base + path, { signal: AbortSignal.timeout(3000), ...options });
  }

  async function report(body) {
    const response = await request('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'null' },
      body,
    });
    return { response, data: await response.json() };
  }

  async function check(name, assertion) {
    total++;
    try {
      await assertion();
      passed++;
      console.log('PASS  ' + name);
    } catch (error) {
      failed = true;
      console.error('FAIL  ' + name + '\n' + error.message);
    }
  }

  try {
    port = await pickDaemonPort();
    base = 'http://127.0.0.1:' + port;
    const daemon = await startDaemon();
    await suite({ check, request, report, spawnDaemon, exitResult, port, daemonOutput: () => daemon.output });
  } catch (error) {
    failed = true;
    total++;
    console.error('FAIL  套件中止: ' + error.message);
  } finally {
    const cleanup = await Promise.allSettled(children.map(async ({ child, closed }) => {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await within(closed, 3000, '未能清理临时 daemon');
    }));
    for (const result of cleanup) {
      if (result.status === 'rejected') {
        failed = true;
        console.error(result.reason.message);
      }
    }
  }

  console.log('\n' + passed + '/' + total + ' 通过');
  process.exitCode = failed ? 1 : 0;
}
