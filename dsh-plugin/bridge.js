// Maps DSH agent events to Liquid AI HUD reports.
//
// This module deliberately has no DSH or HTTP imports so the mapping can be
// exercised with synthetic AssistantStreamFrame payloads in a sandbox.

const MAX_TOKENS_PER_CALL = 1_000_000;
const WIDE_CHAR = 0x2e80;
const DEFAULT_END_SETTLE_MS = 300;
const DEFAULT_HEARTBEAT_MS = 5_000;
const STATE_IDLE = 'idle';
const STATE_THINKING = 'thinking';
const STATE_STREAMING = 'streaming';

function agentIdOf(agent) {
  const id = agent?.id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

// Text-based token estimate for the HUD ripple/TPS display (not billing).
// Wide characters (CJK and similar) count as one token, everything else as
// one unit out of `unitsPerToken`. Kept in integer units so leftovers from
// consecutive deltas add up exactly.
function textUnits(text, unitsPerToken) {
  let units = 0;
  for (const char of text) {
    units += char.codePointAt(0) >= WIDE_CHAR ? unitsPerToken : 1;
  }
  return units;
}

export function createBridge({
  hud,
  unitsPerToken = 4,
  endSettleMs = DEFAULT_END_SETTLE_MS,
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
} = {}) {
  if (!hud || typeof hud.state !== 'function' || typeof hud.tokens !== 'function') {
    throw new TypeError('createBridge requires a HUD client with state() and tokens()');
  }
  const units = Number.isInteger(unitsPerToken) && unitsPerToken > 0 ? unitsPerToken : 4;
  const settleMs = Number.isFinite(endSettleMs) && endSettleMs >= 0 ? endSettleMs : DEFAULT_END_SETTLE_MS;
  const beatMs = Number.isFinite(heartbeatMs) && heartbeatMs > 0 ? heartbeatMs : DEFAULT_HEARTBEAT_MS;

  // Only agents currently running are kept. A record lives from the first
  // running/stream signal until status idle or disposal.
  const agents = new Map();
  let hudState = STATE_IDLE;
  let finishPending = false;
  let closed = false;
  let settleTimer;
  let heartbeatTimer;

  function call(method, ...args) {
    try {
      const result = hud[method]?.(...args);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Telemetry must never escape into DSH's event dispatch.
    }
  }

  function sendState(next) {
    if (closed || next === hudState) return;
    hudState = next;
    call('state', next);
  }

  function sendTokens(count) {
    if (closed || !Number.isInteger(count) || count <= 0) return;
    for (let left = count; left > 0; left -= MAX_TOKENS_PER_CALL) {
      call('tokens', Math.min(left, MAX_TOKENS_PER_CALL));
    }
  }

  function anyStreaming() {
    for (const record of agents.values()) if (record.streaming) return true;
    return false;
  }

  function anyBusy() {
    for (const record of agents.values()) if (record.busy) return true;
    return false;
  }

  function stopHeartbeat() {
    if (!heartbeatTimer) return;
    clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
  }

  // While an agent is busy but not streaming (tool execution, long reasoning),
  // DSH emits no further state changes. Re-assert thinking so the daemon's 10 s
  // thinking timeout does not drop the HUD to idle mid-run.
  function startHeartbeat() {
    if (closed || heartbeatTimer) return;
    heartbeatTimer = setInterval(() => {
      if (closed || hudState !== STATE_THINKING || anyStreaming() || !anyBusy()) {
        stopHeartbeat();
        return;
      }
      call('state', STATE_THINKING);
    }, beatMs);
    if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
  }

  function refresh() {
    if (closed) return;
    if (anyStreaming()) {
      stopHeartbeat();
      return sendState(STATE_STREAMING);
    }
    if (anyBusy()) {
      startHeartbeat();
      return sendState(STATE_THINKING);
    }
    stopHeartbeat();
    if (finishPending) {
      finishPending = false;
      // The daemon holds `done` for its own pulse and then returns to idle.
      // Keep the bridge's logical state at idle so the next run reports cleanly.
      hudState = STATE_IDLE;
      if (typeof hud.done === 'function') call('done');
      else call('state', 'done');
      return;
    }
    sendState(STATE_IDLE);
  }

  function scheduleSettle() {
    if (closed || settleTimer) return;
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      refresh();
    }, settleMs);
    if (typeof settleTimer.unref === 'function') settleTimer.unref();
  }

  function ensure(id) {
    let record = agents.get(id);
    if (!record) {
      record = { busy: false, streaming: false, units: 0 };
      agents.set(id, record);
    }
    return record;
  }

  function markBusy(record) {
    if (record.busy) return false;
    record.busy = true;
    record.streaming = false;
    record.units = 0;
    return true;
  }

  // Adds one delta to the per-agent remainder and returns whole estimated
  // tokens, if any.
  function consume(record, text) {
    record.units += textUnits(text, units);
    const count = Math.floor(record.units / units);
    record.units -= count * units;
    return count;
  }

  function onStatus(payload) {
    const id = agentIdOf(payload?.agent);
    if (!id) return;
    if (payload.status === 'running') {
      const record = ensure(id);
      if (markBusy(record)) refresh();
      return;
    }
    if (payload.status !== 'idle') return;
    const record = agents.get(id);
    if (!record) return;
    agents.delete(id);
    if (record.busy) finishPending = true;
    refresh();
  }

  function onStream(payload) {
    const id = agentIdOf(payload?.agent);
    if (!id) return;
    const frame = payload.frame;
    if (!frame || typeof frame !== 'object') return;

    if (frame.type === 'start') {
      const record = ensure(id);
      let changed = markBusy(record);
      if (record.streaming) {
        record.streaming = false;
        changed = true;
      }
      if (changed) refresh();
      return;
    }

    if (frame.type === 'chunk') {
      const record = ensure(id);
      let changed = markBusy(record);
      const chunk = frame.chunk;
      if (chunk && typeof chunk === 'object') {
        const text = chunk.type === 'text-delta'
          ? chunk.text
          : chunk.type === 'tool-call-delta'
            ? chunk.argumentsDelta
            : null;
        if (typeof text === 'string' && text.length > 0) {
          sendTokens(consume(record, text));
          if (!record.streaming) {
            record.streaming = true;
            changed = true;
          }
        }
        // reasoning-delta keeps the agent busy (thinking) but does not feed
        // tokens, so reasoning shows as thinking rather than fast streaming.
      }
      if (changed) refresh();
      return;
    }

    if (frame.type === 'end') {
      const record = agents.get(id);
      if (!record || !record.streaming) return;
      record.streaming = false;
      // Give status idle a moment to arrive first, otherwise a completed turn
      // flashes thinking between streaming and done. If the agent keeps
      // running (tool phase), settle to thinking shortly after.
      scheduleSettle();
    }
  }

  function handle(name, payload) {
    if (closed) return;
    try {
      if (name === 'agent/status') {
        onStatus(payload);
      } else if (name === 'agent/assistant-stream') {
        onStream(payload);
      } else if (name === 'agent/error') {
        const id = agentIdOf(payload?.agent);
        const record = id ? agents.get(id) : undefined;
        if (record && record.streaming) {
          record.streaming = false;
          scheduleSettle();
        }
      } else if (name === 'agent/disposed') {
        const id = agentIdOf(payload?.agent);
        const record = id ? agents.get(id) : undefined;
        if (!record) return;
        agents.delete(id);
        if (record.busy) finishPending = true;
        refresh();
      }
    } catch {
      // Malformed payloads and mapping bugs stay inside the plugin.
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
    stopHeartbeat();
    if (hudState === STATE_THINKING || hudState === STATE_STREAMING) {
      // Unloading the plugin must not leave a phantom "thinking" HUD until the
      // daemon's own timeout expires.
      try {
        const result = hud.state(STATE_IDLE);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Ignore telemetry failures during teardown.
      }
    }
    hudState = STATE_IDLE;
    agents.clear();
    finishPending = false;
    try {
      const result = hud.close?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Ignore telemetry failures during teardown.
    }
  }

  return { handle, close };
}
