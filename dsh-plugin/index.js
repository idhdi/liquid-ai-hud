// DSH Host-only observer: forwards agent activity to a local Liquid AI HUD
// daemon. It never writes session events and never changes agent decisions.
import { createHudRunClient } from '../sdk/index.mjs';
import { createDiagnostics } from '../sdk/diagnostics.mjs';
import { createBridge } from './bridge.js';
import { DSH_EVENT } from './events.js';

const DEFAULT_BASE_URL = 'http://127.0.0.1:17861';
const DEFAULT_TIMEOUT_MS = 1000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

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

export function apply(ctx, config = {}, { fetch, scheduler } = {}) {
  const options = config && typeof config === 'object' ? config : {};
  const { logger } = options;
  const debug = options.debug === true;
  const diagnostics = createDiagnostics({ component: 'dsh-plugin', logger, debug, now: scheduler && (() => scheduler.now()) });

  let baseUrl = DEFAULT_BASE_URL;
  if (options.baseUrl !== undefined) {
    const normalized = normalizeBaseUrl(options.baseUrl);
    if (normalized) baseUrl = normalized;
    else diagnostics.fail('invalid_base_url');
  }

  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (options.timeoutMs !== undefined) {
    const normalized = normalizeTimeout(options.timeoutMs);
    if (normalized !== null) timeoutMs = normalized;
    else diagnostics.fail('invalid_timeout');
  }

  const hud = createHudRunClient({ baseUrl, timeoutMs, debug, logger, fetch, scheduler });
  const bridge = createBridge({ hud, debug, logger, scheduler });
  const offs = [];

  function register(event) {
    const off = ctx.on(event, (payload) => {
      try {
        bridge.handle(event, payload);
      } catch {
        diagnostics.fail('listener');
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
        diagnostics.fail('listener_cleanup');
      }
    }
    bridge.close();
  }

  try {
    ctx.effect(() => {
      try {
        for (const event of Object.values(DSH_EVENT)) register(event);
      } catch {
        diagnostics.fail('listener_registration');
        cleanup();
      }
      return cleanup;
    }, 'liquid-ai-hud: report DSH activity');
  } catch {
    diagnostics.fail('listener_registration');
    cleanup();
  }
}
