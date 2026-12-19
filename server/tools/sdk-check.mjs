import assert from 'node:assert/strict';
import { createHudClient } from '../../sdk/index.mjs';
import { runChecks } from './check-daemon.mjs';

await runChecks(async ({ check, port, request }) => {
  await check('SDK 上报 thinking → streaming → done，SSE 按序收到', async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const hud = createHudClient({ baseUrl: 'http://127.0.0.1:' + port });
    try {
      const response = await request('/events', { signal: controller.signal });
      assert.equal(response.status, 200);
      const states = [];
      const expected = ['thinking', 'streaming', 'done'];
      const seen = (async () => {
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const event = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (!event.startsWith('event: snapshot\n')) continue;
            const line = event.split('\n').find(part => part.startsWith('data: '));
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

      const report = (async () => {
        await hud.state('thinking');
        await hud.state('streaming');
        hud.tokens(2);
        hud.tokens(3);
        await hud.done();
      })();
      const [final] = await Promise.all([seen, report]);
      assert.deepEqual(states, expected);
      assert.equal(final.tokensTotal, 5);
    } finally {
      clearTimeout(timeout);
      controller.abort();
      await hud.close();
    }
  });
});
