import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const STATES = new Set(['idle', 'thinking', 'streaming', 'done']);
const TOKEN_INTERVAL_MS = 100;
const MAX_REPORT_TOKENS = 1_000_000;

function createSender({ baseUrl = 'http://127.0.0.1:17861', timeoutMs = 1000 } = {}) {
  return async function send(report) {
    try {
      const response = await fetch(new URL('/api/report', baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      // Telemetry must never interrupt work in the host app.
      return false;
    }
  };
}

export function createHudClient(options) {
  const send = createSender(options);
  let pendingTokens = 0;
  let timer;
  let tokenJob;
  let tail = Promise.resolve();
  let closing;

  function enqueue(report) {
    tail = tail.then(async () => { await send(report); });
    return tail;
  }

  function flushTokens() {
    clearTimeout(timer);
    timer = undefined;
    const total = pendingTokens;
    pendingTokens = 0;
    for (let remaining = total; remaining > 0; remaining -= MAX_REPORT_TOKENS) {
      enqueue({ tokens: Math.min(remaining, MAX_REPORT_TOKENS) });
    }
    return tail;
  }

  function scheduleTokens() {
    if (closing || timer || tokenJob || pendingTokens === 0) return;
    timer = setTimeout(() => {
      tokenJob = flushTokens();
      void tokenJob.then(() => {
        tokenJob = undefined;
        scheduleTokens();
      });
    }, TOKEN_INTERVAL_MS);
    timer.unref();
  }

  function state(value) {
    if (closing || !STATES.has(value)) return closing ?? tail;
    flushTokens();
    return enqueue({ state: value });
  }

  return {
    state,
    tokens(count = 1) {
      if (closing || !Number.isInteger(count) || count <= 0 || count > MAX_REPORT_TOKENS) return;
      pendingTokens += count;
      scheduleTokens();
    },
    done() {
      return state('done');
    },
    queue(size) {
      if (closing || !Number.isFinite(size) || size < 0 || size > 64) return closing ?? tail;
      return enqueue({ queue: size });
    },
    close() {
      closing ??= flushTokens();
      return closing;
    },
  };
}

// One client represents one producer instance. A completed or released run
// gets a new runId on the next activity, even if the producer is reused.
export function createHudRunClient({ producerId = randomUUID(), ...options } = {}) {
  const send = createSender(options);
  let run;
  let queue = 0;
  let tail = Promise.resolve();
  let closing;
  let tokenTimer;
  let renewalTimer;
  let pending = 0;
  let tokenDirty = false;

  function publish(final = false) {
    const snapshot = { producerId, ...run, seq: ++run.seq, queue };
    tokenDirty = false;
    pending++;
    tail = tail.then(async () => {
      const report = { ...snapshot, sentAt: Date.now() };
      if (!await send(report) && final) {
        await delay(150);
        await send(report);
      }
    }).finally(() => {
      pending--;
      scheduleTokens();
    });
    return tail;
  }

  function start(state) {
    run = { runId: randomUUID(), seq: 0, state, tokensTotal: 0 };
    renewalTimer = setInterval(() => {
      if (run && pending === 0) publish();
    }, 3000);
    renewalTimer.unref();
  }

  function clearTokenTimer() {
    clearTimeout(tokenTimer);
    tokenTimer = undefined;
  }

  function scheduleTokens() {
    if (!run || !tokenDirty || tokenTimer || pending) return;
    tokenTimer = setTimeout(() => {
      tokenTimer = undefined;
      if (run && tokenDirty) publish();
    }, TOKEN_INTERVAL_MS);
    tokenTimer.unref();
  }

  function finish(state) {
    if (!run) return tail;
    clearTokenTimer();
    clearInterval(renewalTimer);
    run.state = state;
    const result = publish(true);
    run = undefined;
    return result;
  }

  function state(value) {
    if (closing || !STATES.has(value)) return closing ?? tail;
    if (value === 'idle' || value === 'done') return finish(value);
    if (!run) start(value);
    else if (run.state === value) return tail;
    else run.state = value;
    clearTokenTimer();
    return publish();
  }

  return {
    state,
    tokens(count = 1) {
      if (closing || !Number.isInteger(count) || count <= 0 || count > MAX_REPORT_TOKENS) return;
      if (!run) start('streaming');
      run.tokensTotal = Math.min(Number.MAX_SAFE_INTEGER, run.tokensTotal + count);
      tokenDirty = true;
      scheduleTokens();
    },
    done() {
      return state('done');
    },
    queue(size) {
      if (closing || !Number.isFinite(size) || size < 0 || size > 64) return closing ?? tail;
      queue = size;
      if (!run) return tail;
      clearTokenTimer();
      return publish();
    },
    close() {
      closing ??= finish('idle');
      return closing;
    },
  };
}
