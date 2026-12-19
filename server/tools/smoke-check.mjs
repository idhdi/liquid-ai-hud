import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { runChecks } from './check-daemon.mjs';

const fakePath = fileURLToPath(new URL('./fake.mjs', import.meta.url));

await runChecks(async ({ check, port }) => {
  await check('临时 daemon 上的完整冒烟流程', async () => {
    const smoke = spawn(process.execPath, [fakePath], {
      env: { ...process.env, BASE: 'http://127.0.0.1:' + port },
      stdio: 'inherit',
      timeout: 45_000,
      windowsHide: true,
    });
    const [code, signal] = await once(smoke, 'exit');
    assert.equal(code, 0, signal ? '冒烟进程收到信号 ' + signal : undefined);
  });
});
