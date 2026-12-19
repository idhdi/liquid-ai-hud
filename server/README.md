# HUD daemon（核心版 + GPU 采集）

状态：可运行的本地服务核心，包含上报、快照、SSE、运行租约、Node SDK 和 nvidia-smi GPU 采集。

默认监听回环地址 `127.0.0.1:17861`，可通过 `HUD_HOST` 和 `HUD_PORT` 修改。

> **警告**：将 `HUD_HOST` 设为非回环地址（如 `0.0.0.0`），会把无认证的控制接口暴露给能够连接该端口的网络客户端。不建议这样配置。

## 跑起来

daemon 支持 Node.js 18 及以上。检查脚本要求 Node.js 22 及以上，其中 hardening-check 使用 fetch 流式上传（"duplex: 'half'"）。

```powershell
node server/daemon.mjs
```

默认 `HUD_GPU=auto`：有 NVIDIA 独显就用 nvidia-smi 采温度 / 利用率 / 显存 / 功耗；没装驱动或没独显就静默关掉，不影响其它功能。推理在云端、或只想用 780M 时：

```powershell
$env:HUD_GPU='off'; node server/daemon.mjs
```

冒烟（另开终端，约 19s）：

```powershell
node server/tools/fake.mjs
```

GPU 采集的单元与真机检查：

```powershell
node server/tools/gpu-check.mjs             # 12/12，不需要显卡
node server/tools/gpu-check.mjs --real      # 13/13，真机读 nvidia-smi
node server/tools/gpu-daemon-check.mjs      # 8/8，起临时 daemon 验证接入
```

> 在 DSH 沙箱里跑 `--real`、`gpu-daemon-check` 和三个 `*-check.mjs`（`startup`/`api`/`hardening`）需要放行子进程（沙箱内 `spawn` 返回 EPERM）；普通终端直接跑即可。

## 退出码

| 码 | 含义 |
| --- | --- |
| 0 | 正常退出（SIGINT / SIGTERM） |
| 1 | 运行期未捕获异常或服务器错误 |
| 2 | 启动/配置错误：HUD_PORT 非法、端口被占用、HUD_HOST 为空 |

## API

### Origin 校验

所有请求（含 `OPTIONS` 预检和 `/health`）先检查来源。允许无 `Origin` 的本机工具、字面值 `Origin: null`，以及 `http://127.0.0.1` 或 `http://localhost`（可带端口）。其他来源返回 403，且不附加 CORS 允许头。

本地 HTTPS 来源（如 `https://localhost:8443`）和 IPv6 回环来源（如 `http://[::1]:3000`）目前均返回 403。用本地开发服务器打开 lab 时，请使用白名单中的 HTTP 来源。

本地 Wallpaper Engine 2.8.42 探针记录到 `Origin: null`，因此保留此兼容路径。浏览器的沙箱 iframe 也可能使用 `null` 来源。Origin 校验不提供身份认证，仅用于非敏感 HUD 状态。[MDN Origin 说明](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin)

### POST /api/report

Node.js 应用可以用 [Node SDK](../sdk/README.md) 上报状态与 token，SDK 会合并 token 增量并静默处理 daemon 不可用的情况。

支持运行租约的上报方使用同一 API 发送完整快照，字段为 `producerId`、`runId`、递增的 `seq`、毫秒时间戳 `sentAt`、显式 `state`、本轮累计 `tokensTotal`，可附带 `queue`。同一 producer 下的 run ID 应唯一。续租发送下一份快照，重复和乱序快照不重复计数，也不会延长租约。过期快照会被忽略。

租约为 12 秒，`done` 保留 2.5 秒显示，`idle` 立即释放。多路运行优先显示 `streaming`、`thinking`、`done`，活跃运行的队列长度相加。结束记录和去重信息在内存中保留 2 分钟；daemon 重启后，活跃运行会随下一份快照恢复，已结束运行的历史不持久化。快照和健康检查都包含 `activeRuns`。不带运行标识的旧上报仍接受增量 token，状态转换需要显式传入 `state`。

应用在每次状态变化、每个 token chunk、每次采样时调；字段都可选。

```json
{ "state": "streaming", "tokens": 8, "temp": 63, "queue": 2, "source": "deepseek" }
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `state` | `idle\|thinking\|streaming\|done` | 显式状态，立即生效 |
| `tokens` | number | 自上次上报以来的 token 增量。进入流式时需另行上报 `state: "streaming"` |
| `temp` | number | GPU 温度（可选，0–150） |
| `queue` | number | 排队深度（0–64） |
| `source` | string | 调试用，写进日志 |

返回 `{ ok, snapshot }`；非法值返回 400。

JSON 请求体的顶层必须是非数组对象，否则返回 400，错误信息为 `body must be a JSON object`。空请求体仍按 `{}` 处理。
请求体超过 64 KB（65,536 字节）时返回 413，错误信息为 `body too large`，响应包含 `limit`（字节）和 `Connection: close` 响应头。

### GET /api/snapshot

```json
{
  "seq": 12, "ts": 1760000000000, "state": "streaming", "stalled": false,
  "tps": 32, "tokensTotal": 96, "temp": 63, "tempSource": "gpu", "queue": 2,
  "heat": 0.21, "since": 1400, "uptime": 93000,
  "gpu": {
    "mode": "auto", "ok": true, "disabled": false, "error": null, "ageMs": 1200,
    "name": "NVIDIA GeForce RTX 5050 Laptop GPU",
    "tempC": 44, "utilPct": 0, "memUsedMiB": 0, "memTotalMiB": 8151, "powerW": 3.6
  }
}
```

`since` 是进入当前状态的毫秒数；`uptime` 是 daemon 运行时长。
`temp` 永远是调用方上报的值（可能为 `null`）；`tempSource` 表示热层实际用的温度来源（`gpu` / `report` / `null`）。
`gpu.ok=false` 时 `gpu` 的所有数值字段都是 `null`（不展示过期数据）；`gpu.disabled=true` 说明采集已关闭（没卡、`HUD_GPU=off` 或连续失败）。

### GET /events

SSE。连接时先发 `event: init`，之后状态/停滞后立即发 `event: snapshot`，平时每秒一次；15s 心跳注释行。断线由浏览器重连（`retry: 2000`）。 写入出现背压且单个连接的待写数据超过 256 KiB 时，daemon 会断开该连接并从 `sseClients` 计数中移除。

### GET /health

`sseClients` 是当前 SSE 客户端数。`reports` 提供最近约 60 秒已处理的上报数（按秒聚合），包含 `received`、`accepted`、`ignored`、`rejected`。重复、乱序和过期快照计入 `ignored`。校验失败、超大请求体和不允许的 Origin 计入 `rejected`。

`sources` 按 producer 汇总租约状态、活跃运行数和最后接受时间。旧客户端保留最近 60 秒内最多 64 个来源的最后显式状态，该字段是上报记录。它不代表旧全局状态机的当前状态。诊断数据保存在内存中，重启后重新计数。

## GPU 采集

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `HUD_GPU` | `auto` | `auto` 有就采、没有静默关；`nvidia` 同上但会打日志；`off` 完全不碰 GPU |
| `HUD_GPU_CMD` | `nvidia-smi` | 可执行文件名，测试可替换 |
| `HUD_GPU_INDEX` | `0` | 多卡时的 GPU 序号 |
| `HUD_GPU_INTERVAL` | `2500` | 轮询间隔毫秒 |

- 一次 `nvidia-smi --query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw,name --format=csv,noheader,nounits`，只读、无驱动依赖。
- 失败处理：`ENOENT` 立即关闭；其它错误连续 5 次关闭；同步抛错（如 `spawn EPERM`）也按失败计，不会打崩 daemon。关闭直到进程重启，避免刷日志。
- 采样超过 `max(6s, 4×间隔)` 视为过期，`ok=false`、数值置 `null`。

## 状态机

| 规则 | 行为 |
| --- | --- |
| 收到 `tokens > 0` | 更新计数。若已处于 streaming 且 stalled，则恢复流式显示 |
| `streaming` 且 5s 无 token | `stalled = true`（状态仍是 streaming） |
| stalled 后恢复 token | `stalled = false` |
| `done` | 保持 2.5s，然后回 `idle` |
| `thinking` 10s 无后续上报 | 回 `idle`（防应用崩溃卡住） |
| stalled 持续 30s 无 token | 回 `idle`（防永远冻结） |

`tps` 是最近 3s 窗口的滑动平均；`heat` 是 `temp` + `queue` 的 30s EMA（0–1），与 lab 暖层同一口径。温度取 GPU 采样（新鲜时）优先，没有才用上报值；`queue` 始终来自上报，不受 GPU 影响。

## 已验证

`fake.mjs` 13/13：

- 显式上报 thinking → streaming，token 更新 TPS
- 停 token 5s → stalled（HTTP 与 SSE 两侧都确认）
- 恢复 token → 解冻
- done 2.5s → idle
- thinking 10s → idle
- 非法状态 400；OPTIONS 预检 204 + `ACAO: *`；SSE 带 CORS

`gpu-check.mjs --real` 13/13（本机 RTX 5050 Laptop）：

- 解析正常 / 全 N/A / 警告行 / 垃圾输入
- 采样成功后 `ok=true`；超过 `staleMs` 后 `ok=false` 且不带旧数
- 连续 5 次失败关闭；`ENOENT` 关闭并留原因；瞬时失败可恢复；`run` 同步抛错不崩
- 真机读到 `44°C, 0%, 0/8151 MiB, 3.6W`

`gpu-daemon-check.mjs` 8/8：

- `auto`：health 带 gpu、snapshot 有真实采样、GPU 采样优先于上报温度（上报 80 被忽略）
- `off`：不采集、`tempSource=null`，上报 80 后回落到 `report`

`gpu-hud-check.mjs`（lab 侧）7/7：HUD 显示 `RTX 5050 · 44°C · 0% · 0/8151 MiB`，温度取 GPU 采样，live 下滑块只读。

`startup-check.mjs` 6/6、`api-check.mjs` 14/14、`hardening-check.mjs` 7/7（均自启临时 daemon）：

- 端口占用、非法 `HUD_PORT` 和空白 `HUD_HOST` 均退出 2，端口占用提示无 Node 内部栈
- 非对象 body（数组/字符串/数字/布尔/null）与非法字段 400，空 body 200，400 带 CORS
- 外部 Origin 返回 403，无 Origin、null 和本机 HTTP 来源仍可访问。
- 定长和分块的 100 KiB 请求体均返回 413 JSON；SSE 断开后 `sseClients` 归零；413 和 SSE 断开后进程存活
- 慢 SSE 检查在测试子进程中保留 Node 写队列，避免回环 TCP 缓冲区差异。可用 `HUD_CHECK_SSE_REPORTS` 和 `HUD_CHECK_SSE_WAIT_MS` 调整上报次数上限和上报结束后等待时间，默认为 2500 次和 3000 毫秒。

单元测试通过 `npm run test:unit` 运行，定时行为用假时钟或显式时间戳验证。`npm run test:integration` 启动独立的临时 daemon，覆盖真实 HTTP/SSE、冒烟和模拟 GPU 检查。GitHub Actions 配置了 Node.js 18/22 单测，以及 Windows、Linux、macOS 上的回环集成。真实浏览器和显卡的 `live-check`、`gpu-hud-check`、`gpu-check:real` 和 `gpu-daemon-check` 在有相应环境的机器上单独运行。
- SSE 客户端暂停读取，通过最多 2500 次本地状态变更验证积压超限后连接被移除，`sseClients` 归零

## 已知限制 / 下一轮

- **只采 NVIDIA**：nvidia-smi 不覆盖 AMD 780M；推理在云端或换卡时设 `HUD_GPU=off`，靠 `queue` 兜底。`power.draw` 可能返回 `N/A`，解析成 `null`。
- **lab 已接**：`lab/index.html?live=1&daemon=http://127.0.0.1:17861` 用 `/events` + `/api/snapshot` 驱动（`tools/live-check.mjs` 11/11）。壁纸正式包装还没做。
- **Python SDK 待实现**。Node SDK 默认发送运行租约快照。
- 单实例设计：一台机器一个 daemon；多客户端上报会合并，未做优先级。
- 无鉴权：默认监听回环。本机进程可直接读写，浏览器请求受上述 Origin 规则约束。
