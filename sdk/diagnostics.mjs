const LOG_INTERVAL_MS = 10_000;

export function createDiagnostics({ logger, debug = false, component, keys = [], now = Date.now } = {}) {
  const counters = { failures: 0, ...Object.fromEntries(keys.map(key => [key, 0])) };
  let lastError = null;
  let nextLogAt = -Infinity;

  function count(key) {
    counters[key] = (counters[key] ?? 0) + 1;
  }

  function snapshot() {
    return { ...counters, lastError: lastError && { ...lastError } };
  }

  function fail(code, status) {
    count('failures');
    const at = now();
    lastError = { code, at, ...(Number.isInteger(status) ? { status } : {}) };
    if ((!logger && !debug) || at < nextLogAt) return;
    nextLogAt = at + LOG_INTERVAL_MS;
    try {
      const entry = { component, ...snapshot() };
      const result = typeof logger === 'function' ? logger(entry)
        : logger ? logger.warn?.(entry)
          : console.warn('[liquid-ai-hud]', entry);
      void Promise.resolve(result).catch(() => {});
    } catch {
      // A diagnostic sink must never affect the application.
    }
  }

  return { count, fail, snapshot };
}
