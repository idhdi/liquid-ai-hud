import { ServerResponse } from 'node:http';

// Keep writes for the marked test stream in Node's queue, independently of
// kernel TCP buffer sizes. Initial SSE headers still reach the real client.
const write = ServerResponse.prototype.write;
const held = new WeakSet();
const samples = new WeakMap();

ServerResponse.prototype.write = function (chunk, ...args) {
  if (this.req?.headers['x-hud-check-slow-sse'] !== '1' || typeof chunk !== 'string'
      || !chunk.startsWith('event: snapshot\n')) {
    return write.call(this, chunk, ...args);
  }

  if (!held.has(this)) {
    this.socket.cork();
    held.add(this);
  }
  const result = write.call(this, chunk, ...args);
  const sent = (samples.get(this) ?? 0) + 1;
  samples.set(this, sent);
  if (sent === 1 || sent % 100 === 0 || !result) {
    console.log('slow-sse sample ' + JSON.stringify({ snapshots: sent, writableLength: this.writableLength }));
  }
  return result;
};
