import { randomUUID } from 'node:crypto';

const ACTIVE_STATES = new Set(['thinking', 'streaming']);
const TOKEN_INTERVAL_MS = 100;
const RENEW_INTERVAL_MS = 3000;
const MAX_TOKEN_INCREMENT = 1_000_000;

export function createHudClient({
  baseUrl = 'http://127.0.0.1:17861',
  timeoutMs = 1000,
  producerId = randomUUID(),
} = {}) {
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
      timeout = setTimeout(() => controller.abort(), timeoutMs);
      const response = await fetch(new URL('/api/report', baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...job.snapshot, sentAt: Date.now() }),
        signal: controller.signal,
        redirect: 'error',
      });
      await response.body?.cancel();
    } catch {
      // Best-effort reporting must not interrupt the host or retry stale work.
    } finally {
      clearTimeout(timeout);
      inFlight = undefined;
      job.resolve();
      void dispatch();
    }
  }

  function drained() {
    return pending?.completion ?? inFlight?.job.completion ?? Promise.resolve();
  }

  function publish(final = false) {
    clearTimeout(tokenTimer);
    tokenTimer = undefined;
    if (!pending) {
      let resolve;
      const completion = new Promise(done => { resolve = done; });
      pending = { completion, resolve };
    }
    pending.snapshot = { producerId, ...run, seq: ++run.seq, queue };
    pending.final = final;
    const completion = pending.completion;
    if (final && inFlight && !inFlight.job.final) inFlight.controller.abort();
    void dispatch();
    return completion;
  }

  function finish(state) {
    if (!run) return drained();
    clearInterval(renewalTimer);
    run.state = state;
    const completion = publish(true);
    run = undefined;
    return completion;
  }

  function state(value) {
    if (closing) return closing;
    if (value === 'done' || value === 'idle') return finish(value);
    if (!ACTIVE_STATES.has(value)) return drained();
    if (!run) {
      run = { runId: randomUUID(), state: value, tokensTotal: 0, seq: 0 };
      renewalTimer = setInterval(() => { if (run) publish(); }, RENEW_INTERVAL_MS);
      renewalTimer.unref();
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
      if (closing || !run || !Number.isInteger(count) || count <= 0 || count > MAX_TOKEN_INCREMENT) return;
      run.tokensTotal = Math.min(Number.MAX_SAFE_INTEGER, run.tokensTotal + count);
      if (tokenTimer) return;
      tokenTimer = setTimeout(() => publish(), TOKEN_INTERVAL_MS);
      tokenTimer.unref();
    },
    queue(size) {
      if (closing || !Number.isFinite(size) || size < 0 || size > 64) return closing ?? drained();
      queue = size;
      return run ? publish() : drained();
    },
    done() {
      return state('done');
    },
    close() {
      closing ??= finish('idle');
      return closing;
    },
  };
}

export const createHudRunClient = createHudClient;
