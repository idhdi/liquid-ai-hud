// DSH Host-only observer: forwards agent activity to a local Liquid AI HUD
// daemon. It never writes session events and never changes agent decisions.
import Schema from '@deepseek-ai/schemastery';
import { createHudClient } from './vendor/hud-client.mjs';
import { createBridge } from './bridge.js';

const DEFAULT_BASE_URL = 'http://127.0.0.1:17861';
const DEFAULT_TIMEOUT_MS = 1000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const BASE_URL_PATTERN = /^[Hh][Tt][Tt][Pp][Ss]?:\/\/(?:127\.0\.0\.1|[Ll][Oo][Cc][Aa][Ll][Hh][Oo][Ss][Tt]|\[::1\])(?::(?:0|[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?(?:[/?#].*)?$/u;
const EVENTS = ['agent/status', 'agent/assistant-stream', 'agent/error', 'agent/disposed'];

export const Config = Schema.object({
  baseUrl: Schema.string()
    .default(DEFAULT_BASE_URL)
    .pattern(BASE_URL_PATTERN)
    .description('HUD daemon origin; only http(s) loopback hosts are accepted.'),
  timeoutMs: Schema.number()
    .default(DEFAULT_TIMEOUT_MS)
    .min(50)
    .max(30_000)
    .description('Per-report timeout in milliseconds (50-30000).'),
});

// Only a local HUD daemon is supported: this keeps state/count telemetry from
// ever being sent to a remote host, even through a misconfigured patch.
function normalizeBaseUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!LOOPBACK_HOSTS.has(url.hostname)) return null;
  if (url.username || url.password) return null;
  return url.origin;
}

function normalizeTimeout(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 50 || value > 30_000) return null;
  return Math.floor(value);
}

export function apply(ctx, config = {}) {
  const options = config && typeof config === 'object' ? config : {};

  let baseUrl = DEFAULT_BASE_URL;
  if (options.baseUrl !== undefined) {
    const normalized = normalizeBaseUrl(options.baseUrl);
    if (normalized) baseUrl = normalized;
    else console.warn(`[liquid-ai-hud] baseUrl must be an http(s) loopback origin; using ${DEFAULT_BASE_URL}`);
  }

  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (options.timeoutMs !== undefined) {
    const normalized = normalizeTimeout(options.timeoutMs);
    if (normalized !== null) timeoutMs = normalized;
    else console.warn(`[liquid-ai-hud] timeoutMs must be a number in [50, 30000]; using ${DEFAULT_TIMEOUT_MS}`);
  }

  const hud = createHudClient({ baseUrl, timeoutMs });
  const bridge = createBridge({ hud });
  const offs = [];

  function register(event) {
    const off = ctx.on(event, (payload) => {
      try {
        bridge.handle(event, payload);
      } catch {
        // Defensive: the bridge already isolates errors, but a Host event
        // listener must never throw into DSH's dispatch either way.
      }
    });
    if (typeof off === 'function') offs.push(off);
  }

  function cleanup() {
    const current = offs.splice(0);
    for (const off of current) {
      try {
        off();
      } catch {
        // Ignore listener disposal failures.
      }
    }
    bridge.close();
  }

  try {
    ctx.effect(() => {
      for (const event of EVENTS) register(event);
      return cleanup;
    }, 'liquid-ai-hud: report DSH activity');
  } catch (error) {
    cleanup();
    throw error;
  }
}
