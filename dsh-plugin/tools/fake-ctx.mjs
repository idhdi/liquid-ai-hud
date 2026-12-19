// Minimal stand-in for the Cordis context pieces the plugin uses. Tests drive
// events synthetically so no DSH profile or real agent is involved.
export function createFakeCtx() {
  const listeners = new Map();
  const cleanups = [];
  let effectFactories = 0;

  const ctx = {
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        set.delete(listener);
      };
    },
    effect(factory) {
      effectFactories += 1;
      const cleanup = factory();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
      return () => {};
    },
  };

  return {
    ctx,
    emit(event, payload) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(payload);
    },
    dispose() {
      while (cleanups.length > 0) cleanups.pop()();
    },
    listenerCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
    get effectFactories() {
      return effectFactories;
    },
  };
}
