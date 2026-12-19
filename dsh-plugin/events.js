export const DSH_EVENT = Object.freeze({
  STATUS: 'agent/status',
  STREAM: 'agent/assistant-stream',
  ERROR: 'agent/error',
  DISPOSED: 'agent/disposed',
});

export class DshContractError extends TypeError {}

const TOPICS = new Set(Object.values(DSH_EVENT));
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Decode only the parts that drive the HUD. Extra DSH metadata is ignored.
export function decodeDshEvent(name, payload) {
  if (!TOPICS.has(name)) return null;
  const id = payload?.agent?.id;
  if (!isRecord(payload) || typeof id !== 'string' || id.length === 0) {
    throw new DshContractError('expected agent.id');
  }
  if (name === DSH_EVENT.STATUS) {
    if (payload.status === 'running' || payload.status === 'idle') return { id, kind: payload.status };
    throw new DshContractError('unrecognized agent status');
  }
  if (name === DSH_EVENT.ERROR) return { id, kind: 'error' };
  if (name === DSH_EVENT.DISPOSED) return { id, kind: 'disposed' };

  const frame = payload.frame;
  if (!isRecord(frame)) throw new DshContractError('expected assistant stream frame');
  if (frame.type === 'start' || frame.type === 'end') return { id, kind: frame.type };
  if (frame.type !== 'chunk' || !isRecord(frame.chunk)) {
    throw new DshContractError('unrecognized assistant stream frame');
  }
  const chunk = frame.chunk;
  switch (chunk.type) {
    case 'reasoning-delta':
    case 'text-delta':
      if (typeof chunk.text !== 'string') throw new DshContractError('expected chunk.text');
      return { id, kind: 'chunk', text: chunk.type === 'text-delta' ? chunk.text : '' };
    case 'tool-call-delta':
      if (typeof chunk.argumentsDelta !== 'string') throw new DshContractError('expected chunk.argumentsDelta');
      return { id, kind: 'chunk', text: chunk.argumentsDelta };
    default:
      throw new DshContractError('unrecognized assistant stream chunk');
  }
}
