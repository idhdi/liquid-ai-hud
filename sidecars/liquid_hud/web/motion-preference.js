/*
 * Shared visual-motion preference for same-origin Liquid AI HUD pages.
 *
 * This is presentation state only. It never talks to the daemon, and pausing
 * motion must not pause data collection, SSE handling, offline clearing, or
 * reconnect attempts in whichever page consumes it.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'liquidHud.motion.v1';
  var CHANNEL_NAME = 'liquidHud.motion';
  var root = global.document.documentElement;
  var listeners = new Set();
  var channel = null;

  function readStoredPaused() {
    try {
      return global.localStorage.getItem(STORAGE_KEY) === 'paused';
    } catch (_) {
      return false;
    }
  }

  var current = readStoredPaused();

  function emit(paused) {
    current = Boolean(paused);
    root.dataset.motion = current ? 'paused' : 'running';
    for (var listener of Array.from(listeners)) {
      try {
        listener(current);
      } catch (error) {
        global.setTimeout(function () { throw error; }, 0);
      }
    }
  }

  function setPaused(value) {
    var paused = Boolean(value);
    try {
      global.localStorage.setItem(STORAGE_KEY, paused ? 'paused' : 'running');
    } catch (_) {
      // Storage can be unavailable; BroadcastChannel still syncs live tabs.
    }
    if (channel) {
      try {
        channel.postMessage({ type: 'motion', paused: paused });
      } catch (_) {
        // The local update below still applies to this tab.
      }
    }
    emit(paused);
  }

  try {
    if (typeof global.BroadcastChannel === 'function') {
      channel = new global.BroadcastChannel(CHANNEL_NAME);
      channel.addEventListener('message', function (event) {
        var message = event.data;
        if (message && message.type === 'motion') emit(Boolean(message.paused));
      });
    }
  } catch (_) {
    channel = null;
  }

  global.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY || event.key === null) emit(readStoredPaused());
  });

  global.LiquidHudMotion = Object.freeze({
    storageKey: STORAGE_KEY,
    channelName: CHANNEL_NAME,
    isPaused: function () { return current; },
    setPaused: setPaused,
    subscribe: function (listener) {
      listeners.add(listener);
      listener(current);
      return function () { listeners.delete(listener); };
    }
  });

  emit(current);
})(window);
