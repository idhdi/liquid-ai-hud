import { randomUUID } from 'node:crypto';
import { createDiagnostics } from './diagnostics.mjs';
import { HUD_STATE, REPORT_PATH, isHudState, isQueue, isRunSnapshot, isTerminalState, isTokenIncrement } from './protocol.mjs';
import { systemScheduler } from './scheduler.mjs';

const TOKEN_INTERVAL_MS = 100;
const RENEW_INTERVAL_MS = 3000;

export function createHudClient({
  baseUrl = 'http://127.0.0.1:17861',
  timeoutMs = 1000,
  producerId = randomUUID(),
  debug = false,
  logger,
  fetch: fetchReport = globalThis.fetch,
  scheduler = systemScheduler,
} = {}) {
  const diagnostics = createDiagnostics({
    component: 'sdk', debug, logger, now: () => scheduler.now(),
    keys: ['attempted', 'httpSuccess', 'dropped', 'rejected', 'timedOut', 'cancelled', 'coalesced', 'ignoredUpdates'],
  });
  let run;
  let queue = 0;
  let pending;
  let inFlight;
  let closing;
  let tokenTimer;
  let renewalTimer;

  async function dispatch() {
    if (inFlight || !pending) return;
    const job = pending;
    pending = undefined;
    const controller = new AbortController();
    inFlight = { job, controller };
    let timeout;
    try {
      const report = { ...job.snapshot, sentAt: scheduler.now() };
      if (!isRunSnapshot(report)) {
        diagnostics.count('dropped');
        diagnostics.fail('invalid_snapshot');
        return;
      }
      diagnostics.count('attempted');
      timeout = scheduler.setTimeout(() => controller.abort('timeout'), timeoutMs);
      const response = await fetchReport(new URL(REPORT_PATH, baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        signal: controller.signal,
        redirect: 'error',
      });
      if (response.ok) diagnostics.count('httpSuccess');
      else {
        diagnostics.count('rejected');
        diagnostics.count('dropped');
        diagnostics.fail('http_rejected', response.status);
      }
      await response.body?.cancel().catch(() => {});
    } catch {
      diagnostics.count('dropped');
      if (controller.signal.reason === 'superseded') diagnostics.count('cancelled');
      else if (controller.signal.reason === 'timeout') {
        diagnostics.count('timedOut');
        diagnostics.fail('timeout');
      } else diagnostics.fail('transport');
    } finally {
      scheduler.clearTimeout(timeout);
      inFlight = undefined;
      job.resolve();
      void dispatch();
    }
  }

  function drained() {
    return pending?.completion ?? inFlight?.job.completion ?? Promise.resolve();
  }

  function publish(final = false) {
    scheduler.clearTimeout(tokenTimer);
    tokenTimer = undefined;
    if (pending) {
      diagnostics.count('coalesced');
    } else {
      let resolve;
      const completion = new Promise(done => { resolve = done; });
      pending = { completion, resolve };
    }
    pending.snapshot = { producerId, ...run, seq: ++run.seq, queue };
    pending.final = final;
    const completion = pending.completion;
    if (final && inFlight && !inFlight.job.final) inFlight.controller.abort('superseded');
    void dispatch();
    return completion;
  }

  function finish(state) {
    if (!run) return drained();
    scheduler.clearInterval(renewalTimer);
    run.state = state;
    const completion = publish(true);
    run = undefined;
    return completion;
  }

  function state(value) {
    if (closing) return closing;
    if (!isHudState(value)) {
      diagnostics.count('ignoredUpdates');
      return drained();
    }
    if (isTerminalState(value)) return finish(value);
    if (!run) {
      run = { runId: randomUUID(), state: value, tokensTotal: 0, seq: 0 };
      renewalTimer = scheduler.setInterval(() => { if (run) publish(); }, RENEW_INTERVAL_MS);
      renewalTimer?.unref?.();
    } else if (value === run.state) {
      return drained();
    } else {
      run.state = value;
    }
    return publish();
  }

  return {
    state,
    tokens(count = 1) {
      if (closing || !run || !Number.isInteger(count) || count === 0 || !isTokenIncrement(count)) {
        diagnostics.count('ignoredUpdates');
        return;
      }
      run.tokensTotal = Math.min(Number.MAX_SAFE_INTEGER, run.tokensTotal + count);
      if (tokenTimer !== undefined) return;
      tokenTimer = scheduler.setTimeout(() => publish(), TOKEN_INTERVAL_MS);
      tokenTimer?.unref?.();
    },
    queue(size) {
      if (closing || !isQueue(size)) {
        diagnostics.count('ignoredUpdates');
        return closing ?? drained();
      }
      queue = size;
      return run ? publish() : drained();
    },
    done() {
      return state(HUD_STATE.DONE);
    },
    close() {
      closing ??= finish(HUD_STATE.IDLE);
      return closing;
    },
    getDiagnostics: diagnostics.snapshot,
  };
}

export const createHudRunClient = createHudClient;
