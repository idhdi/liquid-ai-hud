// Maps DSH agent events to Liquid AI HUD reports.
//
// This module deliberately has no DSH or HTTP imports so the mapping can be
// exercised with synthetic AssistantStreamFrame payloads in a sandbox.

import { HUD_STATE, MAX_TOKEN_INCREMENT } from '../sdk/protocol.mjs';
import { decodeDshEvent, DshContractError } from './events.js';
const WIDE_CHAR = 0x2e80;
const DEFAULT_END_SETTLE_MS = 300;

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
  onContractMismatch = (event, reason) => console.warn('[liquid-ai-hud] DSH event ignored (' + event + '): ' + reason),
} = {}) {
  if (!hud || typeof hud.state !== 'function' || typeof hud.tokens !== 'function') {
    throw new TypeError('createBridge requires a HUD client with state() and tokens()');
  }
  const units = Number.isInteger(unitsPerToken) && unitsPerToken > 0 ? unitsPerToken : 4;
  const settleMs = Number.isFinite(endSettleMs) && endSettleMs >= 0 ? endSettleMs : DEFAULT_END_SETTLE_MS;

  // Only agents currently running are kept. A record lives from the first
  // running/stream signal until status idle or disposal.
  const agents = new Map();
  const reportedContracts = new Set();
  let hudState = HUD_STATE.IDLE;
  let finishPending = false;
  let closed = false;
  let settleTimer;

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
    for (let left = count; left > 0; left -= MAX_TOKEN_INCREMENT) {
      call('tokens', Math.min(left, MAX_TOKEN_INCREMENT));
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

  function refresh() {
    if (closed) return;
    if (anyStreaming()) return sendState(HUD_STATE.STREAMING);
    if (anyBusy()) return sendState(HUD_STATE.THINKING);
    if (finishPending) {
      finishPending = false;
      // The daemon holds `done` for its own pulse and then returns to idle.
      // Keep the bridge's logical state at idle so the next run reports cleanly.
      hudState = HUD_STATE.IDLE;
      if (typeof hud.done === 'function') call('done');
      else call('state', HUD_STATE.DONE);
      return;
    }
    sendState(HUD_STATE.IDLE);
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

  function onStatus({ id, kind }) {
    if (kind === 'running') {
      const record = ensure(id);
      if (markBusy(record)) refresh();
      return;
    }
    const record = agents.get(id);
    if (!record) return;
    agents.delete(id);
    if (record.busy) finishPending = true;
    refresh();
  }

  function onStream({ id, kind, text }) {
    if (kind === 'start') {
      const record = ensure(id);
      let changed = markBusy(record);
      if (record.streaming) {
        record.streaming = false;
        changed = true;
      }
      if (changed) refresh();
      return;
    }

    if (kind === 'chunk') {
      const record = ensure(id);
      let changed = markBusy(record);
      let count = 0;
      if (text.length > 0) {
        count = consume(record, text);
        if (!record.streaming) {
          record.streaming = true;
          changed = true;
        }
      }
      if (changed) refresh();
      sendTokens(count);
      return;
    }

    if (kind === 'end') {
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
      let event;
      try {
        event = decodeDshEvent(name, payload);
      } catch (error) {
        if (!reportedContracts.has(name)) {
          reportedContracts.add(name);
          const reason = error instanceof DshContractError ? error.message : 'could not read event payload';
          onContractMismatch(name, reason);
        }
        return;
      }
      if (!event) return;
      if (event.kind === 'running' || event.kind === 'idle') {
        onStatus(event);
      } else if (event.kind === 'error') {
        const record = agents.get(event.id);
        if (record?.streaming) {
          record.streaming = false;
          scheduleSettle();
        }
      } else if (event.kind === 'disposed') {
        const record = agents.get(event.id);
        if (!record) return;
        agents.delete(event.id);
        if (record.busy) finishPending = true;
        refresh();
      } else {
        onStream(event);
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
    if (hudState === HUD_STATE.THINKING || hudState === HUD_STATE.STREAMING) {
      // Unloading the plugin must not leave a phantom "thinking" HUD until the
      // daemon's own timeout expires.
      try {
        const result = hud.state(HUD_STATE.IDLE);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Ignore telemetry failures during teardown.
      }
    }
    hudState = HUD_STATE.IDLE;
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
