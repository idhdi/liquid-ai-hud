// Layer 1 sandbox check: synthetic DSH events -> plugin -> SDK -> real daemon.
// The daemon runs on an ephemeral loopback port; no DSH profile is involved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createHudRunClient } from '../../sdk/index.mjs';
import { RUN_LEASE_MS } from '../../server/run-leases.mjs';
import { apply } from '../index.js';
import { createFakeCtx } from './fake-ctx.mjs';
import { runChecks } from '../../server/tools/check-daemon.mjs';

function status(agent, value) {
  return { agent, status: value };
}

function streamEvent(agent, frame) {
  return { agent, frame };
}

async function waitForSnapshot(request, matches, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    const response = await request('/api/snapshot');
    last = await response.json();
    if (matches(last)) return last;
    await delay(50);
  }
  throw new Error('snapshot timeout, last state=' + last?.state);
}

await runChecks(async ({ check, request, port }) => {
  const base = 'http://127.0.0.1:' + port;

  await check('合成事件经插件和 SDK 驱动真实 daemon：SSE 依次收到 thinking、streaming、done', async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const fake = createFakeCtx();
    const agent = { id: 'sandbox-agent' };
    try {
      const response = await request('/events', { signal: controller.signal });
      assert.equal(response.status, 200);
      const states = [];
      const expected = ['thinking', 'streaming', 'done'];
      const seen = (async () => {
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const bytes of response.body) {
          buffer += decoder.decode(bytes, { stream: true });
          let end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const event = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (!event.startsWith('event: snapshot\n')) continue;
            const line = event.split('\n').find((part) => part.startsWith('data: '));
            const snapshot = JSON.parse(line.slice(6));
            if (states.length === 0 && snapshot.state === 'idle') continue;
            if (snapshot.state === states.at(-1)) continue;
            states.push(snapshot.state);
            assert.equal(snapshot.state, expected[states.length - 1]);
            if (snapshot.state === 'done') return snapshot;
          }
        }
        assert.fail('SSE ended before done');
      })();

      const drive = (async () => {
        apply(fake.ctx, { baseUrl: base, timeoutMs: 2000 });
        fake.emit('agent/status', status(agent, 'running'));
        fake.emit('agent/assistant-stream', streamEvent(agent, {
          type: 'start', attemptId: 'a1', revision: 0, turn: 1, step: 1,
        }));
        fake.emit('agent/assistant-stream', streamEvent(agent, {
          type: 'chunk', attemptId: 'a1', revision: 0, index: 0, time: Date.now(),
          chunk: { type: 'reasoning-delta', index: 0, text: 'plan' },
        }));
        const beforeText = await waitForSnapshot(request, snapshot => snapshot.state === 'thinking');
        assert.equal(beforeText.tokensTotal, 0);
        assert.equal(beforeText.state, 'thinking');

        fake.emit('agent/assistant-stream', streamEvent(agent, {
          type: 'chunk', attemptId: 'a1', revision: 0, index: 1, time: Date.now(),
          chunk: { type: 'text-delta', index: 0, text: 'hello world' },
        }));
        await waitForSnapshot(request, snapshot => snapshot.state === 'streaming' && snapshot.tokensTotal === 2);
        fake.emit('agent/assistant-stream', streamEvent(agent, {
          type: 'end', attemptId: 'a1', revision: 0, index: 2,
          outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 },
        }));
        fake.emit('agent/status', status(agent, 'idle'));
      })();

      const [final] = await Promise.all([seen, drive]);
      assert.deepEqual(states, expected);
      assert.equal(final.tokensTotal, 2);
    } finally {
      clearTimeout(timeout);
      controller.abort();
      fake.dispose();
    }
  });

  await check('插件卸载时把 streaming 清回 idle，并移除监听', async () => {
    const fake = createFakeCtx();
    const agent = { id: 'sandbox-leave' };
    try {
      apply(fake.ctx, { baseUrl: base, timeoutMs: 2000 });
      fake.emit('agent/status', status(agent, 'running'));
      fake.emit('agent/assistant-stream', streamEvent(agent, {
        type: 'chunk', attemptId: 'a2', revision: 0, index: 0, time: Date.now(),
        chunk: { type: 'text-delta', index: 0, text: 'abcdefgh' },
      }));
      await waitForSnapshot(request, (snapshot) => snapshot.state === 'streaming');
      fake.dispose();
      for (const event of ['agent/status', 'agent/assistant-stream', 'agent/error', 'agent/disposed']) {
        assert.equal(fake.listenerCount(event), 0);
      }
      await waitForSnapshot(request, (snapshot) => snapshot.state === 'idle');
    } finally {
      fake.dispose();
    }
  });

  await check('异常退出的生产者租约过期，其他生产者继续显示', async () => {
    const sdk = new URL('../../sdk/index.mjs', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { createHudRunClient } from ${JSON.stringify(sdk)};
      const hud = createHudRunClient({ baseUrl: process.argv[1], producerId: 'crash-profile' });
      await hud.state('streaming');
      process.send('ready');
    `, base], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
    const exited = once(child, 'exit');
    const survivor = createHudRunClient({ baseUrl: base, producerId: 'surviving-profile' });
    try {
      // Keep the producer alive through IPC until the test kills it without close().
      await Promise.race([
        once(child, 'message', { signal: AbortSignal.timeout(4000) }),
        exited.then(() => { throw new Error('producer exited before reporting'); }),
      ]);
      await survivor.state('thinking');
      await waitForSnapshot(request, value => value.activeRuns === 2 && value.state === 'streaming');
      child.kill('SIGKILL');
      await exited;
      const current = await waitForSnapshot(request, value => value.activeRuns === 1, RUN_LEASE_MS + 2000);
      assert.equal(current.state, 'thinking');
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await survivor.close();
    }
  });
});
