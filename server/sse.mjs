const MAX_PENDING = 64 * 1024;

function writable(res) {
  return !res.closed && !res.destroyed && !res.writableEnded &&
    !res.writableFinished && res.writable !== false && !res.socket?.destroyed &&
    (res.writableLength ?? 0) <= MAX_PENDING;
}

// A false write() result signals backpressure, not necessarily a failed write.
export function writeSse(res, frame) {
  try {
    if (!writable(res)) return false;
    res.write(frame);
    return writable(res);
  } catch {
    return false;
  }
}

export function createSseClients() {
  const clients = new Set();
  function drop(res) {
    if (clients.delete(res) && !res.destroyed) res.destroy();
  }
  function send(res, frame) {
    if (!writeSse(res, frame)) drop(res);
  }
  function broadcast(frame) {
    for (const res of clients) send(res, frame);
  }
  return {
    get size() { return clients.size; },
    add(res) {
      clients.add(res);
      res.once('close', () => clients.delete(res));
      res.once('error', () => drop(res));
      send(res, 'event: ready\ndata: {}\n\n');
    },
    publish(value) { broadcast('data: ' + JSON.stringify(value) + '\n\n'); },
    heartbeat() { broadcast(': heartbeat\n\n'); },
    close() { for (const res of clients) drop(res); },
  };
}
