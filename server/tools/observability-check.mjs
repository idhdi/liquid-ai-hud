import assert from 'node:assert/strict';
import { runChecks } from './check-daemon.mjs';

await runChecks(async ({ check, report, request }) => {
  await check('/health 区分接受、忽略、拒绝并按来源汇总', async () => {
    const leased = JSON.stringify({
      producerId: 'lease-profile', runId: 'first-run', state: 'streaming',
      seq: 1, tokensTotal: 1, sentAt: Date.now(),
    });
    assert.equal((await report(leased)).response.status, 200);
    assert.equal((await report(leased)).data.accepted, false);
    assert.equal((await report('{"source":"legacy-profile","state":"thinking"}')).response.status, 200);
    assert.equal((await report('[]')).response.status, 400);
    assert.equal((await report('{')).response.status, 400);
    assert.equal((await report('{}' + ' '.repeat(65_536))).response.status, 413);
    const denied = await request('/api/report', { method: 'POST', headers: { Origin: 'https://example.invalid' }, body: '{}' });
    assert.equal(denied.status, 403);
    await denied.json();

    const response = await request('/health');
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.deepEqual(health.reports, { windowMs: 60_000, received: 7, accepted: 2, ignored: 1, rejected: 4 });
    assert.deepEqual(health.sources.map(({ lastReportAt, ...source }) => {
      assert.ok(Number.isSafeInteger(lastReportAt));
      return source;
    }), [
      { kind: 'lease', source: 'lease-profile', state: 'streaming', activeRuns: 1 },
      { kind: 'legacy', source: 'legacy-profile', lastReportedState: 'thinking' },
    ]);
  });
});
