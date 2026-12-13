// Capture a real-time screenshot over CDP (virtual time does not advance
// CSS transitions / WAAPI, so the lab must be sampled on the wall clock).
import { writeFileSync } from 'node:fs';

import { connectCDP } from './cdp.mjs';
const url = process.argv[2];
const out = process.argv[3];
const waitMs = Number(process.argv[4] || 4000);
const width = Number(process.argv[5] || 1920);
const height = Number(process.argv[6] || 1080);
if (!url || !out) {
  console.error('usage: node shot.mjs <url> <out.png> [waitMs] [width] [height]');
  process.exit(2);
}

const cdp = await connectCDP();
try {
  await cdp.setViewport(width, height);
  await cdp.navigate(url);
  await new Promise((r) => setTimeout(r, waitMs));

  const info = await cdp.evaluate(`(() => {
      const scene = document.querySelector('#scene');
      const b1 = document.querySelector('.b1');
      const hud = document.querySelector('#hud');
      return {
        state: scene?.dataset.state,
        glow: scene ? getComputedStyle(scene).getPropertyValue('--glow').trim() : null,
        blobBg: b1 ? getComputedStyle(b1).backgroundColor : null,
        hudHidden: hud ? hud.classList.contains('hidden') : null,
        hudDisplay: hud ? getComputedStyle(hud).display : null,
        ripples: document.querySelectorAll('.ripple').length,
        fps: document.querySelector('#fps')?.textContent,
        heat: document.querySelector('#metaHeat')?.textContent,
        rate: document.querySelector('#metaRate')?.textContent,
        dpr: window.devicePixelRatio,
        size: [innerWidth, innerHeight],
        renderer: (() => {
          try {
            const c = document.createElement('canvas');
            const gl = c.getContext('webgl2') || c.getContext('webgl');
            if (!gl) return 'no-webgl';
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          } catch { return 'webgl-error'; }
        })(),
      };
    })()`);

  writeFileSync(out, await cdp.screenshot({ captureBeyondViewport: false }));
  console.log(JSON.stringify(info));
} finally {
  await cdp.close();
}
