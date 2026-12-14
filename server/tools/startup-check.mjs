import assert from 'node:assert/strict';
import { runChecks } from './check-daemon.mjs';

const port = 17994;
await runChecks(port, async ({ check, request, spawnDaemon, exitResult }) => {
  async function assertHealthy() {
    const response = await request('/health');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
  }

  await check('首次启动后 /health 可达', assertHealthy);

  let collision;
  await check('同端口启动返回退出码 2', async () => {
    collision = await exitResult(spawnDaemon());
    assert.equal(collision.code, 2, collision.output);
  });
  await check('端口占用提示不含 Node 内部栈', () => {
    assert.match(collision?.output ?? '', /已被占用/);
    assert.doesNotMatch(collision.output, /node:internal/);
  });
  await check('HUD_PORT=abc 返回退出码 2 并提示 HUD_PORT', async () => {
    const { code, output } = await exitResult(spawnDaemon('abc'));
    assert.equal(code, 2, output);
    assert.match(output, /HUD_PORT/);
  });
  await check('HUD_HOST 空白返回退出码 2', async () => {
    const { code, output } = await exitResult(spawnDaemon(port, { HUD_HOST: '   ' }));
    assert.equal(code, 2, output);
    assert.match(output, /HUD_HOST/);
  });

  await check('首次启动的 daemon 仍可用', assertHealthy);
});
