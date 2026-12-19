const STATES = new Set(['idle', 'thinking', 'streaming', 'done']);
const TOKEN_INTERVAL_MS = 100;
const MAX_REPORT_TOKENS = 1_000_000;

export function createHudClient({ baseUrl = 'http://127.0.0.1:17861', timeoutMs = 1000 } = {}) {
  let pendingTokens = 0;
  let timer;
  let tokenJob;
  let tail = Promise.resolve();
  let closing;

  async function send(report) {
    try {
      const response = await fetch(new URL('/api/report', baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
      await response.body?.cancel();
    } catch {
      // Telemetry must never interrupt work in the host app.
    }
  }

  function enqueue(report) {
    tail = tail.then(() => send(report));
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
