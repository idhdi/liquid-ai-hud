// GPU 采集器 — 轮询 nvidia-smi，给 daemon 提供温度 / 利用率 / 显存 / 功耗。
//
// 只读、不依赖驱动库：nvidia-smi 一条命令拿全部字段，2.5s 一次，开销可忽略。
//
// 环境变量:
//   HUD_GPU          auto（默认）| nvidia | off
//   HUD_GPU_CMD      可执行文件名（默认 nvidia-smi），测试可替换
//   HUD_GPU_INDEX    GPU 序号（默认 0；笔记本一般只有 0）
//   HUD_GPU_INTERVAL 轮询间隔毫秒（默认 2500）
//
// auto    : 采不到就静默关闭，不影响 daemon 其它功能
// nvidia  : 同上，但会打一条明确日志（确认机器上该有独显时用）
// off     : 完全不碰 GPU（推理在云端 / 只用 780M 时用）
//
// 采样失败的处理：ENOENT（没装 nvidia-smi）立即关闭；其它瞬时错误连续 5 次后关闭。
// 关闭只到进程重启为止，避免每 2.5s 刷日志。
import { execFile } from 'node:child_process';

const MODES = new Set(['auto', 'nvidia', 'off']);
const FIELDS = [
  'temperature.gpu',
  'utilization.gpu',
  'memory.used',
  'memory.total',
  'power.draw',
  'name',
];

/**
 * 解析 `nvidia-smi --format=csv,noheader,nounits` 的单行输出。
 * 例: `45, 0, 0, 8151, 4.22, NVIDIA GeForce RTX 5050 Laptop GPU`
 * 全 N/A 或格式不对返回 null。
 */
export function parseSmi(raw) {
  if (typeof raw !== 'string') return null;
  const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  for (const line of lines) {
    // 只认数字或 N/A 开头的行，跳过警告文本
    if (!/^(?:\d|N\/A)/i.test(line)) continue;
    const parts = line.split(',').map((s) => s.trim());
    if (parts.length < 6) continue;

    const num = (s) => {
      const v = Number.parseFloat(s);
      return Number.isFinite(v) ? v : null;
    };
    const tempC = num(parts[0]);
    const utilPct = num(parts[1]);
    if (tempC === null && utilPct === null) continue;

    return {
      name: parts.slice(5).join(',').trim() || null,
      tempC: tempC === null ? null : Math.round(tempC * 10) / 10,
      utilPct,
      memUsedMiB: num(parts[2]),
      memTotalMiB: num(parts[3]),
      powerW: num(parts[4]),
    };
  }
  return null;
}

function defaultRun(cmd, args, cb) {
  execFile(cmd, args, { timeout: 4000, windowsHide: true, maxBuffer: 64 * 1024, encoding: 'utf8' }, cb);
}

/**
 * 创建一个采样器。不会自动启动，需调用 start()。
 * opts.run(args, cb) 可注入（测试用），cb(err, stdout)。
 */
export function createGpuSampler(opts = {}) {
  const modeRaw = String(opts.mode ?? process.env.HUD_GPU ?? 'auto').toLowerCase();
  const mode = MODES.has(modeRaw) ? modeRaw : 'auto';
  const cmd = opts.cmd ?? process.env.HUD_GPU_CMD ?? 'nvidia-smi';
  const index = String(opts.index ?? process.env.HUD_GPU_INDEX ?? '0');
  const intervalMs = Math.max(1000, Number(opts.intervalMs ?? process.env.HUD_GPU_INTERVAL ?? 2500) || 2500);
  const staleMs = opts.staleMs ?? Math.max(6000, intervalMs * 4);
  const run = opts.run ?? ((args, cb) => defaultRun(cmd, args, cb));
  const log = opts.log ?? (() => {});
  if (!MODES.has(modeRaw)) log('未知 HUD_GPU=' + JSON.stringify(modeRaw) + '，按 auto 处理');

  const args = ['--query-gpu=' + FIELDS.join(','), '--format=csv,noheader,nounits', '-i', index];

  let timer = null;
  let sample = null;
  let sampledAt = 0;
  let failures = 0;
  let disabled = mode === 'off';
  let error = disabled ? 'HUD_GPU=off' : null;
  let inflight = false;

  function fail(err) {
    failures += 1;
    const missing = Boolean(err) && err.code === 'ENOENT';
    error = missing ? '找不到 ' + cmd : (err && err.message) || String(err);
    if (missing) {
      disabled = true;
      log('GPU 采集关闭（' + cmd + ' 不存在）');
      return;
    }
    if (failures >= 5) {
      disabled = true;
      log('GPU 采集连续失败 ' + failures + ' 次，关闭: ' + error);
    }
  }

  function onResult(err, stdout) {
    inflight = false;
    if (err) {
      fail(err);
      return;
    }

    const parsed = parseSmi(stdout);
    if (!parsed) {
      failures += 1;
      error = '无法解析 ' + cmd + ' 输出';
      if (failures >= 5) {
        disabled = true;
        log('GPU 采集连续失败 ' + failures + ' 次，关闭: ' + error);
      }
      return;
    }

    failures = 0;
    error = null;
    sample = parsed;
    sampledAt = Date.now();
  }

  function poll() {
    if (disabled || inflight) return;
    inflight = true;
    // execFile 在 spawn 失败时会同步抛（EPERM/EINVAL），不能让它掀翻 daemon
    try {
      run(args, onResult);
    } catch (err) {
      inflight = false;
      fail(err);
    }
  }

  return {
    mode,
    start() {
      if (disabled) {
        if (mode === 'nvidia') log('GPU 采集未启动: ' + error);
        return;
      }
      poll();
      timer = setInterval(poll, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    /** 立刻采一次（不等下一个 interval）。 */
    pollOnce() {
      poll();
    },
    /** 当前可用的采样值；ok=false 时数值字段一律为 null（不展示过期数据）。 */
    current() {
      const now = Date.now();
      const fresh = !disabled && sample !== null && now - sampledAt <= staleMs;
      return {
        mode,
        ok: fresh,
        disabled,
        error: disabled ? error : null,
        ageMs: sample === null ? null : now - sampledAt,
        name: fresh ? sample.name : null,
        tempC: fresh ? sample.tempC : null,
        utilPct: fresh ? sample.utilPct : null,
        memUsedMiB: fresh ? sample.memUsedMiB : null,
        memTotalMiB: fresh ? sample.memTotalMiB : null,
        powerW: fresh ? sample.powerW : null,
      };
    },
  };
}
