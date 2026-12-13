import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';

export function launch(t, overrides = {}) {
  const env = { ...process.env, PORT: '0' };
  delete env.HUD_HOST;
  delete env.HUD_PORT;
  const child = spawn(process.execPath, ['sidecars/liquid_hud/server.mjs'], {
    cwd: new URL('../', import.meta.url), env: { ...env, ...overrides }, timeout: 10000,
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  return child;
}

export async function start(t) {
  const child = launch(t);
  const url = await Promise.race([
    once(child.stdout, 'data').then(([line]) => String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0]),
    once(child, 'exit').then(([code]) => { throw Error('Unexpected exit ' + code); }),
  ]);
  return async (path) => {
    const res = await fetch(url + path, { signal: AbortSignal.timeout(3000) });
    assert.equal(res.status, 200);
    return res;
  };
}
