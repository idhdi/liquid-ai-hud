export const HUD_STATE = Object.freeze({
  IDLE: 'idle',
  THINKING: 'thinking',
  STREAMING: 'streaming',
  DONE: 'done',
});
export const REPORT_PATH = '/api/report';
export const MAX_TOKEN_INCREMENT = 1_000_000;
export const MAX_QUEUE = 64;
const MAX_TEMP = 150;
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const STATES = Object.values(HUD_STATE);

const inRange = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
export const isReportId = value => typeof value === 'string' && ID.test(value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isHudState = value => STATES.includes(value);
export const isTerminalState = value => value === HUD_STATE.IDLE || value === HUD_STATE.DONE;
export const isTokenIncrement = value => inRange(value, MAX_TOKEN_INCREMENT);
export const isQueue = value => inRange(value, MAX_QUEUE);

export function isRunSnapshot(report) {
  if (!isRecord(report)) return false;
  const { producerId, runId, seq, sentAt, state, tokensTotal, queue = 0 } = report;
  return isReportId(producerId) && isReportId(runId)
    && Number.isSafeInteger(seq) && seq >= 1 && Number.isSafeInteger(sentAt)
    && isHudState(state) && Number.isSafeInteger(tokensTotal) && tokensTotal >= 0
    && isQueue(queue);
}

function invalid(error) {
  return { ok: false, error };
}

export function validateReport(body) {
  if (!isRecord(body)) {
    return invalid('body must be a JSON object');
  }
  if (Object.hasOwn(body, 'producerId') || Object.hasOwn(body, 'runId')) {
    return isRunSnapshot(body) ? { ok: true, kind: 'run' } : invalid('invalid run snapshot');
  }
  const { state, tokens, temp, queue } = body;
  if (state != null && !isHudState(state)) return invalid('state must be one of ' + STATES.join('|'));
  if (tokens != null && !isTokenIncrement(tokens)) {
    return invalid('tokens must be a number in [0, ' + MAX_TOKEN_INCREMENT.toExponential().replace('+', '') + ']');
  }
  if (temp != null && !inRange(temp, MAX_TEMP)) return invalid('temp must be a number in [0, ' + MAX_TEMP + ']');
  if (queue != null && !isQueue(queue)) return invalid('queue must be a number in [0, ' + MAX_QUEUE + ']');
  return { ok: true, kind: 'legacy' };
}
