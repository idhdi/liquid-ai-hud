import { HUD_STATE } from '../sdk/protocol.mjs';

export const DONE_DISPLAY_MS = 2500;
const THINKING_IDLE_MS = 10_000;
const STREAM_STALL_MS = 5000;
const STREAM_IDLE_MS = 30_000;

export function legacyTimeout(state, now) {
  if (state.state === HUD_STATE.DONE && state.doneAt && now - state.doneAt > DONE_DISPLAY_MS) {
    return 'done-idle';
  }
  if (state.state === HUD_STATE.STREAMING) {
    const idleFor = now - (state.lastTokenAt || state.enteredAt);
    if (idleFor > STREAM_IDLE_MS) return 'stream-idle';
    if (!state.stalled && idleFor > STREAM_STALL_MS) return 'stall';
  }
  if (state.state === HUD_STATE.THINKING && !state.stalled && now - state.lastActivity > THINKING_IDLE_MS) {
    return 'thinking-idle';
  }
  return null;
}
