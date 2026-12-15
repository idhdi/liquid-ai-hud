// Poll the demo timeline over real time and print state transitions.
import { connectCDP } from './cdp.mjs';
const url = process.argv[2];
const totalMs = Number(process.argv[3] || 22000);
const stepMs = Number(process.argv[4] || 1000);

const cdp = await connectCDP();
try {
  await cdp.navigate(url);
  const started = Date.now();
  let last = null;
  while (Date.now() - started <= totalMs) {
    await new Promise((r) => setTimeout(r, stepMs));
    const v = await cdp.evaluate(`(() => {
        const scene = document.querySelector('#scene');
        return {
          state: scene?.dataset.state,
          stalled: scene?.classList.contains('is-stalled'),
          tps: document.querySelector('#tps')?.value,
          demo: document.querySelector('#demo')?.checked,
          ripples: document.querySelectorAll('.ripple').length,
          heat: document.querySelector('#metaHeat')?.textContent,
        };
      })()`);
    const line = `${String(Date.now() - started).padStart(5)}ms  ${v.state.padEnd(9)} stalled=${String(v.stalled).padEnd(5)} tps=${String(v.tps).padStart(3)} demo=${v.demo} ripples=${v.ripples} heat=${v.heat}`;
    if (!last || last !== `${v.state}|${v.stalled}|${v.tps}`) {
      console.log(line);
      last = `${v.state}|${v.stalled}|${v.tps}`;
    }
  }
} finally {
  await cdp.close();
}
