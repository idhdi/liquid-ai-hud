(() => {
  'use strict';

  /* ============================================================
     Tiny physics state machine.
     - motion  : continuous, eased toward the state target
     - viscosity: how slowly that easing responds (state property)
     - heat    : continuous, EMA of temperature + queue
     - ripple  : continuous, driven by smoothed tokens/s, rate-limited
     - stalled : modifier, target speed 0 + desaturated water
     ============================================================ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clamp01 = (v) => clamp(v, 0, 1);
  const smoothstep = (a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const expEase = (dt, tau) => 1 - Math.exp(-dt / tau);

  const params = new URLSearchParams(location.search);
  const CLEAN = params.get('clean') === '1';
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LIVE = params.get('live') === '1';
  const DAEMON = (params.get('daemon') || 'http://127.0.0.1:17861').replace(/\/+$/, '');
  const bootAt = performance.now();

  const live = {
    enabled: LIVE,
    connected: false,
    offline: false,
    lastAt: 0,
    es: null,
    snapshot: null,
    gpu: null,
    retries: 0,
    posted: 0,
  };

  const scene = $('#scene');
  const water = $('.water');
  const hud = $('#hud');
  const reveal = $('#reveal');
  const ripplesEl = $('#ripples');

  const els = {
    blob1: $('.b1'),
    blob2: $('.b2'),
    blob3: $('.b3'),
    blob4: $('.b4'),
    shaft1: $('.s1'),
    shaft2: $('.s2'),
    caustics: $('.caustics'),
    surface: $('.surface'),
  };

  const ui = {
    stateLabel: $('#stateLabel'),
    stallBadge: $('#stallBadge'),
    fps: $('#fps'),
    tps: $('#tps'),
    tpsOut: $('#tpsOut'),
    temp: $('#temp'),
    tempRow: $('#temp').closest('.row'),
    tempOut: $('#tempOut'),
    queue: $('#queue'),
    queueOut: $('#queueOut'),
    stall: $('#stall'),
    demo: $('#demo'),
    buttons: $$('[data-set-state]'),
    metaRipple: $('#metaRipple'),
    metaHeat: $('#metaHeat'),
    metaRate: $('#metaRate'),
    liveBadge: $('#liveBadge'),
    gpuLine: $('#gpuLine'),
    hint: $('#hint'),
  };

  const STATE = {
    idle:      { motion: 0.42, viscosity: 0.88, ripple: 0.03 },
    thinking:  { motion: 1.05, viscosity: 0.96, ripple: 0.12 },
    streaming: { motion: 2.60, viscosity: 0.22, ripple: null },
    done:      { motion: 0.72, viscosity: 0.60, ripple: 0.00 },
  };

  const sim = {
    name: 'idle',
    stalled: false,
    stalledAuto: false,
    tps: 0,
    temp: 52,
    queue: 0,
    measuredTps: 0,
    heat: 0,
    rippleRate: 0,
    rippleAcc: 0,
    enterAt: 0,
    fps: 60,
  };

  const mot = {
    phase: 0.8,
    speed: 0,
    viscosity: STATE.idle.viscosity,
  };

  const demo = { active: false, t0: 0, step: 0 };

  const CHUNK = 8;
  const RIPPLE_CAP = 8;
  const RIPPLE_RATE_CAP = 5;
  const TAU_HEAT = 9;
  const STALL_AFTER = 5000;

  let W = window.innerWidth;
  let H = window.innerHeight;
  let lastMs = performance.now();
  let hudHidden = false;
  let activeRipples = 0;
  let flashTimer = 0;
  let fpsFrames = 0;
  let fpsSince = lastMs;
  let hudTick = 0;

  /* ---------- state ---------- */

  function setState(name, opts = {}) {
    if (!STATE[name]) return;

    setStalled(false);
    sim.name = name;
    scene.dataset.state = name;
    ui.stateLabel.textContent = name;

    for (const button of ui.buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.setState === name));
    }

    sim.enterAt = performance.now();

    if (name === 'done' && !opts.silentDone) {
      scene.classList.remove('flash');
      void scene.offsetWidth;
      scene.classList.add('flash');
      window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => scene.classList.remove('flash'), 1200);

      spawnRipple({
        x: W * 0.5,
        y: H * 0.11,
        size: Math.max(W, H) * 0.52,
        dur: 3200,
        alpha: 0.20,
        force: true,
      });
    }

    if (demo.active && !opts.keepDemo) stopDemo();
  }

  function setStalled(value, opts = {}) {
    if (sim.stalled === value) {
      if (value) {
        sim.stalledAuto = Boolean(opts.auto);
        ui.stall.checked = true;
        ui.stallBadge.hidden = false;
        scene.classList.add('is-stalled');
      }
      return;
    }

    sim.stalled = value;
    sim.stalledAuto = value ? Boolean(opts.auto) : false;
    ui.stall.checked = value;
    ui.stallBadge.hidden = !value;
    scene.classList.toggle('is-stalled', value);

    if (!value) {
      sim.enterAt = performance.now();
      sim.rippleAcc = 0;
    }
  }

  function setTps(value, fromUi = false) {
    sim.tps = clamp(Number(value) || 0, 0, 120);
    const v = String(Math.round(sim.tps));
    if (ui.tps.value !== v) ui.tps.value = v;
    ui.tpsOut.textContent = v;
    if (fromUi && demo.active) stopDemo();
  }

  function setTemp(value, fromUi = false) {
    sim.temp = clamp(Number(value) || 0, 30, 95);
    const v = String(Math.round(sim.temp));
    if (ui.temp.value !== v) ui.temp.value = v;
    ui.tempRow.classList.remove('is-unavailable');
    ui.tempOut.textContent = v;
    if (fromUi && demo.active) stopDemo();
  }

  function setTempUnavailable() {
    ui.tempRow.classList.add('is-unavailable');
    ui.tempOut.textContent = '—';
  }

  function setQueue(value, fromUi = false) {
    sim.queue = clamp(Number(value) || 0, 0, 12);
    const v = String(Math.round(sim.queue));
    if (ui.queue.value !== v) ui.queue.value = v;
    ui.queueOut.textContent = v;
    if (fromUi && demo.active) stopDemo();
  }

  /* ---------- live daemon (lab only) ---------- */

  function setLiveBadge(mode) {
    const badge = ui.liveBadge;
    if (!LIVE) { badge.hidden = true; return; }
    badge.hidden = false;
    badge.className = 'badge ' + mode;
    badge.textContent = mode === 'offline' ? 'daemon offline' : mode === 'live' ? 'live' : 'connecting';
  }

  function livePost(body) {
    live.posted += 1;
    fetch(DAEMON + '/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => { /* 离线时由 stepLive 的回落逻辑兜底 */ });
  }

  function handleLive(raw) {
    let snap = null;
    try { snap = JSON.parse(raw); } catch { return; }
    applySnapshot(snap);
  }

  function applySnapshot(snap) {
    if (!snap || typeof snap.state !== 'string' || !STATE[snap.state]) return;
    live.lastAt = performance.now();
    live.snapshot = snap;
    live.connected = true;
    live.offline = false;
    setLiveBadge('live');

    setTps(typeof snap.tps === 'number' ? snap.tps : 0);
    // GPU 采集器有新鲜值时，温度以它为准（和 daemon 热层口径一致）
    live.gpu = snap.gpu || null;
    const gpuTemp = live.gpu && live.gpu.ok ? live.gpu.tempC : null;
    const temp = Number.isFinite(gpuTemp) ? gpuTemp : snap.temp;
    if (Number.isFinite(temp)) setTemp(temp);
    else setTempUnavailable();
    if (typeof snap.queue === 'number') setQueue(snap.queue);

    if (snap.state !== sim.name) setState(snap.state, { keepDemo: true });
    if (Boolean(snap.stalled) !== sim.stalled) setStalled(Boolean(snap.stalled));
  }

  function connectLive() {
    if (!LIVE) return;
    if (live.es && live.es.readyState !== EventSource.CLOSED) return;
    setLiveBadge(live.lastAt ? 'live' : 'connecting');
    const es = new EventSource(DAEMON + '/events');
    live.es = es;
    es.addEventListener('init', (event) => { live.retries = 0; handleLive(event.data); });
    es.addEventListener('snapshot', (event) => handleLive(event.data));
    es.onopen = () => {
      live.connected = true;
      setLiveBadge('live');
    };
    es.onerror = () => {
      live.connected = false;
      if (live.offline) return;
      setLiveBadge(live.lastAt && performance.now() - live.lastAt < 4000 ? 'live' : 'connecting');
      if (es.readyState === EventSource.CLOSED) {
        live.retries += 1;
        const delay = Math.min(10000, 500 * Math.pow(2, live.retries));
        window.setTimeout(connectLive, delay);
      }
    };
  }

  function stepLive(now) {
    if (!LIVE || live.offline) return;
    if (live.lastAt && now - live.lastAt <= 4000) return;
    if (!live.lastAt && now - bootAt < 4000) return;

    live.offline = true;
    live.connected = false;
    setLiveBadge('offline');
    ui.gpuLine.hidden = true;
    setTps(0);
    setQueue(0);
    setTempUnavailable();
    if (sim.name !== 'idle') setState('idle', { silentDone: true });
    // The smoothed load visuals are derived from live data, so do not let
    // them keep showing the last active run after the daemon is gone.
    sim.measuredTps = 0;
    sim.rippleRate = 0;
    sim.rippleAcc = 0;
    sim.heat = 0;
    ripplesEl.replaceChildren();
    activeRipples = 0;
  }

  /* ---------- HUD visibility ---------- */
  function setHudHidden(value) {
    hudHidden = CLEAN ? true : value;
    hud.classList.toggle('hidden', hudHidden);
    reveal.hidden = CLEAN ? true : !hudHidden;
  }

  /* ---------- ripples ---------- */

  function spawnRipple(opts = {}) {
    if (REDUCED) return;
    if (!opts.force && activeRipples >= RIPPLE_CAP) return;

    const size = opts.size ?? (44 + Math.random() * 200);
    const x = opts.x ?? W * (0.08 + Math.random() * 0.84);
    const y = opts.y ?? H * (0.04 + Math.random() * 0.26);
    const el = document.createElement('div');
    el.className = 'ripple';
    el.style.left = `${x.toFixed(1)}px`;
    el.style.top = `${y.toFixed(1)}px`;
    el.style.width = `${size.toFixed(1)}px`;
    el.style.height = `${size.toFixed(1)}px`;
    ripplesEl.appendChild(el);
    activeRipples += 1;

    const duration = opts.dur ?? (2500 + Math.random() * 900 + mot.viscosity * 900);
    const alpha = opts.alpha ?? (0.30 + Math.random() * 0.18);

    const anim = el.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.18, 0.13)', opacity: 0 },
        { opacity: alpha, offset: 0.1 },
        { transform: 'translate(-50%, -50%) scale(1.9, 1.35)', opacity: 0 },
      ],
      {
        duration,
        delay: opts.delay ?? 0,
        easing: 'cubic-bezier(0.18, 0.6, 0.3, 1)',
        fill: 'forwards',
      }
    );

    const done = () => {
      if (!el.isConnected) return;
      el.remove();
      activeRipples = Math.max(0, activeRipples - 1);
    };
    anim.onfinish = done;
    anim.oncancel = done;
  }

  /* ---------- simulation ---------- */

  function step(dt, now) {
    // auto-stall: streaming but no token source for a while
    // (live 模式下 stalled 完全由 daemon 决定，本地不猜)
    if (!LIVE) {
      if (sim.name === 'streaming' && sim.tps <= 0 && !sim.stalled && now - sim.enterAt > STALL_AFTER) {
        setStalled(true, { auto: true });
      }
      // auto-recover only from an automatic stall
      if (sim.stalled && sim.stalledAuto && sim.tps > 0) {
        setStalled(false);
      }
    }

    const streaming = sim.name === 'streaming' && !sim.stalled;
    const tpsTarget = streaming ? sim.tps : 0;
    sim.measuredTps += (tpsTarget - sim.measuredTps) * expEase(dt, 1.2);

    // last time tokens were actually flowing (feeds the stall timer)
    if (streaming && sim.tps > 0) {
      sim.enterAt = now;
    }

    // heat: live 用 daemon 算好的 30s EMA，这里只做 1s 快照之间的平滑
    if (LIVE) {
      const heatTarget = !live.offline && live.snapshot ? clamp01(live.snapshot.heat || 0) : 0;
      sim.heat += (heatTarget - sim.heat) * expEase(dt, 0.8);
    } else {
      // heat: sustained temperature + queue, not raw VRAM
      const heatTarget = clamp01(
        smoothstep(64, 90, sim.temp) * 0.8 + smoothstep(4, 12, sim.queue) * 0.25
      );
      sim.heat += (heatTarget - sim.heat) * expEase(dt, TAU_HEAT);
    }

    // ripple rate: state base or token throughput, smoothed + capped
    let rippleTarget;
    if (sim.stalled) {
      rippleTarget = 0;
    } else if (sim.name === 'streaming') {
      rippleTarget = sim.measuredTps / CHUNK;
    } else {
      rippleTarget = STATE[sim.name].ripple;
    }
    if (REDUCED) rippleTarget = 0;
    rippleTarget = Math.min(rippleTarget, RIPPLE_RATE_CAP);

    sim.rippleRate += (rippleTarget - sim.rippleRate) * expEase(dt, 1.3);
    sim.rippleAcc += clamp(sim.rippleRate, 0, RIPPLE_RATE_CAP) * dt;
    if (sim.rippleAcc > 3) sim.rippleAcc = 3;
    while (sim.rippleAcc >= 1) {
      sim.rippleAcc -= 1;
      spawnRipple();
    }

    // motion speed: eased with viscosity as response time
    const cfg = STATE[sim.name];
    const target = sim.stalled ? 0 : cfg.motion * (REDUCED ? 0.15 : 1);
    const responseTau = 0.35 + mot.viscosity * 1.8;
    mot.speed += (target - mot.speed) * expEase(dt, responseTau);
    mot.viscosity += (cfg.viscosity - mot.viscosity) * expEase(dt, 0.6);
    mot.phase += mot.speed * dt * 0.38;
  }

  /* ---------- motion render ---------- */

  function xf(el, x, y, sx = 1, sy = sx, rot = 0) {
    el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${rot}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
  }

  function renderMotion() {
    const p = mot.phase;
    const w = W;
    const h = H;

    const breath = 1 + Math.sin(p * 1.6) * 0.035;
    const stretch = 1 + Math.sin(p * 1.1 + 0.8) * 0.05;

    xf(
      els.blob1,
      Math.sin(p * 0.82) * w * 0.10 - w * 0.14,
      Math.cos(p * 0.57) * h * 0.08 - h * 0.16,
      breath * 1.12,
      breath * 0.90,
      -14
    );
    xf(
      els.blob2,
      Math.cos(p * 0.62) * w * 0.12 + w * 0.17,
      Math.sin(p * 0.78 + 1.4) * h * 0.09 + h * 0.08,
      stretch * 1.22,
      stretch * 0.84,
      18
    );
    xf(
      els.blob3,
      Math.sin(p * 1.05 + 2.2) * w * 0.085 - w * 0.04,
      Math.cos(p * 0.72 + 0.7) * h * 0.06 + h * 0.18,
      1.48,
      0.70,
      -28
    );
    xf(
      els.blob4,
      Math.cos(p * 0.88 + 0.4) * w * 0.07 + w * 0.12,
      Math.sin(p * 0.64 + 2) * h * 0.05 - h * 0.20,
      1 + Math.sin(p * 1.4 + 0.6) * 0.06,
      1 + Math.sin(p * 1.4 + 0.6) * 0.06,
      0
    );

    const shaft1X = Math.sin(p * 0.3) * w * 0.05;
    const shaft2X = Math.cos(p * 0.26 + 1) * w * 0.06;
    els.shaft1.style.transform = `rotate(14deg) translate3d(${shaft1X.toFixed(2)}px, 0, 0)`;
    els.shaft2.style.transform = `rotate(-11deg) translate3d(${shaft2X.toFixed(2)}px, 0, 0)`;

    const surfaceY = Math.sin(p * 0.5) * h * 0.008;
    const surfaceScale = 1 + Math.sin(p * 0.33) * 0.05;
    els.surface.style.transform = `translate3d(0, ${surfaceY.toFixed(2)}px, 0) scaleY(${surfaceScale.toFixed(4)})`;

    els.caustics.style.transform = `translate3d(${(Math.sin(p * 0.22) * w * 0.015).toFixed(2)}px, ${(Math.sin(p * 0.17) * h * 0.01).toFixed(2)}px, 0) scale(${(1 + Math.sin(p * 0.3) * 0.008).toFixed(5)})`;

    const waterScale = 1 + Math.sin(p * 1.1) * (sim.name === 'thinking' ? 0.008 : 0.003);
    water.style.transform = `scale(${waterScale.toFixed(5)})`;

    scene.style.setProperty('--heat', sim.heat.toFixed(4));
  }

  /* ---------- HUD ---------- */

  function shortGpuName(name) {
    if (!name) return 'GPU';
    const s = String(name)
      .replace(/^NVIDIA\s+/i, '')
      .replace(/^GeForce\s+/i, '')
      .replace(/\s*Laptop GPU$/i, '')
      .trim();
    return s || 'GPU';
  }

  function updateGpuLine() {
    const g = live.gpu;
    const show = Boolean(LIVE && !live.offline && g && g.ok);
    ui.gpuLine.hidden = !show;
    if (!show) return;

    const parts = [shortGpuName(g.name)];
    if (typeof g.tempC === 'number') parts.push(Math.round(g.tempC) + '°C');
    if (typeof g.utilPct === 'number') parts.push(Math.round(g.utilPct) + '%');
    if (typeof g.memUsedMiB === 'number' && typeof g.memTotalMiB === 'number') {
      parts.push(Math.round(g.memUsedMiB) + '/' + Math.round(g.memTotalMiB) + ' MiB');
    }
    ui.gpuLine.textContent = parts.join(' · ');
  }

  function updateHud(now) {
    hudTick += 1;
    if (hudTick % 6 !== 0) return;
    ui.metaRipple.textContent = sim.rippleRate.toFixed(1);
    ui.metaHeat.textContent = String(Math.round(sim.heat * 100));
    ui.metaRate.textContent = String(Math.round(sim.measuredTps));
    ui.fps.textContent = `${Math.round(sim.fps)} fps`;
    updateGpuLine();
  }

  /* ---------- demo ---------- */

  const DEMO_STEPS = [
    { t: 0, fn: () => { setState('idle', { keepDemo: true }); setTps(0); setTemp(52); setQueue(0); } },
    { t: 1800, fn: () => { setState('thinking', { keepDemo: true }); } },
    { t: 5200, fn: () => { setState('streaming', { keepDemo: true }); setTps(6); } },
    { t: 6200, fn: () => { setTps(20); } },
    { t: 7400, fn: () => { setTps(44); } },
    { t: 10600, fn: () => { setTps(0); } },
    { t: 12200, fn: () => { setStalled(true); } },
    { t: 12800, fn: () => { setTemp(86); setQueue(4); } },
    { t: 16600, fn: () => { setState('done', { keepDemo: true }); } },
    { t: 17800, fn: () => { setTemp(52); setQueue(0); } },
    { t: 19500, fn: () => { setState('idle', { keepDemo: true }); } },
    { t: 21800, fn: () => {} },
  ];

  function startDemo() {
    demo.active = true;
    demo.t0 = performance.now();
    demo.step = 0;
    ui.demo.checked = true;
  }

  function stopDemo() {
    if (!demo.active) return;
    demo.active = false;
    demo.step = 0;
    ui.demo.checked = false;
  }

  function stepDemo(now) {
    if (!demo.active) return;
    const elapsed = now - demo.t0;
    while (demo.step < DEMO_STEPS.length && elapsed >= DEMO_STEPS[demo.step].t) {
      DEMO_STEPS[demo.step].fn();
      demo.step += 1;
    }
    if (demo.step >= DEMO_STEPS.length) {
      demo.t0 = now;
      demo.step = 0;
    }
  }

  /* ---------- loop ---------- */

  function frame(now) {
    const dt = Math.min(0.05, (now - lastMs) / 1000);
    lastMs = now;

    fpsFrames += 1;
    if (now - fpsSince >= 500) {
      sim.fps = fpsFrames * 1000 / (now - fpsSince);
      fpsSince = now;
      fpsFrames = 0;
    }

    stepDemo(now);
    stepLive(now);
    step(dt, now);
    renderMotion();
    updateHud(now);
    window.requestAnimationFrame(frame);
  }

  /* ---------- events ---------- */

  for (const button of ui.buttons) {
    button.addEventListener('click', () => {
      if (LIVE) {
        livePost({ state: button.dataset.setState });
        return;
      }
      setState(button.dataset.setState);
    });
  }

  ui.tps.addEventListener('input', () => { if (!LIVE) setTps(ui.tps.value, true); });
  ui.temp.addEventListener('input', () => { if (!LIVE) setTemp(ui.temp.value, true); });
  ui.queue.addEventListener('input', () => { if (!LIVE) setQueue(ui.queue.value, true); });

  ui.stall.addEventListener('change', () => {
    if (LIVE) return;
    if (ui.stall.checked && sim.name !== 'streaming') setState('streaming');
    setStalled(ui.stall.checked);
  });

  ui.demo.addEventListener('change', () => {
    if (LIVE) return;
    if (ui.demo.checked) startDemo();
    else stopDemo();
  });

  reveal.addEventListener('click', () => setHudHidden(false));

  window.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();

    if (['1', '2', '3', '4'].includes(key)) {
      event.preventDefault();
      const name = ['idle', 'thinking', 'streaming', 'done'][Number(key) - 1];
      if (LIVE) livePost({ state: name });
      else setState(name);
      return;
    }

    if (key === 's') {
      event.preventDefault();
      if (LIVE) return;
      if (sim.name !== 'streaming') setState('streaming');
      setStalled(!sim.stalled);
      return;
    }

    if (key === ' ') {
      event.preventDefault();
      if (LIVE) return;
      if (demo.active) stopDemo();
      else startDemo();
      return;
    }

    if (key === 'h') {
      event.preventDefault();
      if (!CLEAN) setHudHidden(!hudHidden);
      return;
    }

    if (key === 'f') {
      event.preventDefault();
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    }
  });

  window.addEventListener('resize', () => {
    W = window.innerWidth;
    H = window.innerHeight;
  });

  /* ---------- boot ---------- */

  function boot() {
    if (params.get('instant') === '1') {
      document.documentElement.classList.add('no-fx');
    }

    setTps(params.get('tps') ?? 0);
    setTemp(params.get('temp') ?? 52);
    setQueue(params.get('queue') ?? 0);

    setState(params.get('state') || 'idle', { silentDone: true });
    mot.phase = Number(params.get('phase')) || 0.8;
    mot.speed = REDUCED ? 0 : STATE[sim.name].motion;

    if (params.has('heat')) {
      sim.heat = clamp01(Number(params.get('heat')) || 0);
      scene.style.setProperty('--heat', sim.heat.toFixed(4));
    }

    if (params.get('stall') === '1') setStalled(true);

    if (CLEAN) {
      scene.classList.add('clean');
      setHudHidden(true);
      reveal.hidden = true;
    } else if (params.get('hud') === '0') {
      setHudHidden(true);
    }

    if (LIVE) {
      ui.demo.disabled = true;
      ui.stall.disabled = true;
      ui.tps.disabled = true;
      ui.temp.disabled = true;
      ui.queue.disabled = true;
      ui.demo.checked = false;
      setTempUnavailable();
      ui.hint.textContent = 'live · ' + DAEMON.replace(/^https?:\/\//, '') + ' · 断线自动回落 idle';
      setLiveBadge('connecting');
    }

    if (params.get('demo') === '1' && !LIVE) {
      window.setTimeout(startDemo, 350);
    }

    if (LIVE) connectLive();

    window.requestAnimationFrame(frame);
  }

  boot();

  // available to the screenshot/probe harness only
  window.__lab = { sim, mot, live, setState, setStalled, setTps, setTemp, setQueue, spawnRipple };
})();
