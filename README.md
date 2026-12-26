# Liquid AI HUD

**Q 版只读液态 HUD**：独立可见的正式页消费 DSH daemon 的真实事件流；Antigravity sidecar 的根页面只做动效开关；可写的模拟调试台保留在 `lab/`。

五步路线已完成，过程、边界与未来方向见 [ROADMAP.md](ROADMAP.md)。Antigravity 插件的安装与侧栏说明见 [PLUGIN.md](PLUGIN.md)。

## Q 版正式 HUD

1. 启动 daemon（默认 `http://127.0.0.1:17861`），并让 DSH 的 HUD 插件上报真实活动。接入方式见 [server/README.md](server/README.md) 与 [dsh-plugin/README.md](dsh-plugin/README.md)。
2. 启动现有 sidecar：在 `sidecars/liquid_hud` 运行 `node server.mjs`（默认 `http://127.0.0.1:4173`，支持 `PORT`）。
3. 独立标签页打开 `http://127.0.0.1:4173/q/`。默认只读订阅 `http://127.0.0.1:17861/events`；其他 daemon 地址用 `?daemon=http://127.0.0.1:端口`。
4. 动效开关在同一个 sidecar 的根地址 `http://127.0.0.1:4173/`（Antigravity Aux Pane 的入口）。它和 Q 页必须**同源**，通过本机 `localStorage + BroadcastChannel` 同步暂停偏好；直接打开 `file://`、换浏览器配置或换端口不会共享。

在 cmd 中跨盘进入仓库要用 `cd /d`；例如 `cd /d D:\dsh-buliding\liquid-ai-hud`。daemon 与 sidecar 都是前台进程，各占一个终端窗口。

### 正式页边界

- **独立、只读**：Q 页只有 `GET /events` 订阅和同源静态资源，没有按钮、输入框、模拟控制、`1–4` 快捷键或 `/api/report` 调用。
- **真实语义**：显示 daemon 实际提供的状态、累计估算 tokens、吞吐 tps、queue、GPU/上报温度和热层。`tokensTotal` 不是额度余额，`queue` 不是运行中的 Agent 数，无有效温度显示 `—`，不伪造额度或活跃 Agent 数。
- **离线恢复**：断线被判离线后清空 tokens、tps、queue、温度、热层及派生雨滴，恢复后 SSE 自动重连。
- **动效偏好**：默认运行，刷新保留，清除该来源的本地数据后恢复运行。偏好不经过 daemon，不改状态协议。
- **暂停只停视觉**：只冻结焦散、状态脉冲、悬停轮廓、倾斜和雨滴等动画。SSE 接收、读数刷新、状态颜色、离线看门狗、断线清零和自动重连由独立数据路径继续执行。

### 真实桌面核验（2026-12-26）

- 在本机真实 Windows 桌面的 **Chrome 窗口**（非无头）中，用已连接的 DSH HUD 插件上报当前 DSH Desktop 会话。Q 页实际显示真实 `thinking`、tokens 与 tps；daemon 日志同时记录了真实 DSH 上报的 `thinking` / `streaming` / `stalled` 与 tokens 事件。页面截图采样到的是 `thinking`，未单独截到 Q 页的 `streaming` 帧。
- 在真实 Chrome 的第二个同源标签打开根动效开关，点击暂停后 Q 页立即变为「动效已暂停 · 数据仍更新」。暂停后第一次采样为 2,694 tokens，稍后为 2,872 tokens；同时 daemon `/api/snapshot` 返回 `tokensTotal: 2872`、`state: thinking`，证明真实数据在暂停期间继续刷新。恢复开关后 Q 页回到「动效运行中」。
- 这次验证中 daemon 由受限会话启动，`nvidia-smi` 子进程报 `spawn EPERM`，GPU 采集失败关闭；Q 页如实显示 `—`，没有回退成假温度。正常终端下 daemon 的 GPU 采集路径此前已有真机记录，见 `server/README.md`。
- **尚未独立核验的宿主边界**：这次没有获得 Antigravity 桌面应用的操作授权，因此未在真实 Antigravity Aux Pane 内观察或点击。已验证的是同一 sidecar 根页面在真实 Chrome 同源标签中的开关与同步；「在 Antigravity 实际界面内渲染和操作」仍属于宿主专属的未实测项，不能由 Chrome 或早先无头截图代替。

自动化验收证据（无头 Chrome）与本轮真实桌面截图保存在仓库外的 `D:\dsh-buliding\liquid-ai-hud-q-evidence\`，不随发布内容提交。

## 独立 lab：视觉与状态调试台

[lab/index.html](lab/index.html) 是第一阶段样机：全屏环境光背景 + 液态物理状态机。默认纯前端模拟，可写；它不是正式页，正式页也没有带走其中的调试控件。

直接双击打开（Chrome / Edge 111+），纯静态、无构建。四态为 `idle`（冷青慢速）、`thinking`（蓝紫、黏度高）、`streaming`（亮青、吞吐驱动涟漪）、`done`（翠绿收束）；`stalled` 是流式中断修饰符，水面冻结、去饱和。热层是温度与排队驱动的暗部暖色，不做色相插值；吞吐先平滑再按块生成涟漪，封顶 5/s。

| 操作 | 作用 |
| --- | --- |
| `1` – `4` | idle / thinking / streaming / done（live 下会 POST 到 daemon） |
| `S` | 冻结 / 解冻 stalled（仅本地模拟） |
| `Space` | 自动演示，约 22s 循环 |
| `H` | 收起 / 唤出控制台 |
| `F` | 全屏 |

### lab 接 live daemon（可写调试）

```text
lab/index.html?live=1&daemon=http://127.0.0.1:17861
```

- 状态、tps、温度、排队、热层来自 daemon；stalled 由 daemon 判定。
- 有 NVIDIA 独显且 `nvidia-smi` 可用时，daemon 自动采样温度；HUD 多一行 GPU 型号、温度、占用与显存。没有有效 GPU 温度时才用上报温度；两者都没有时显示 `—`。
- live 下点 `1–4` 或按数字键会 `POST /api/report` 写 daemon；这是 lab 专用，正式 Q 页没有这条路径。
- 断线后清空旧读数并回落 idle，恢复后自动重连。`?demo=1` 仅用于本地模拟，live 时不会启动。

lab 的模拟 URL 参数：`state=idle|thinking|streaming|done`、`tps=0..120`、`temp=30..95`、`queue=0..12`、`heat=0..1`、`stall=1`、`demo=1`、`clean=1`、`hud=0`、`instant=1`、`live=1`、`daemon=http://127.0.0.1:17861`。

## 运行环境与 npm 命令

daemon、SDK 与 sidecar 静态服务支持 **Node.js 18+**；浏览器/CDP 工具与检查脚本要求 **Node.js 22+**（全局 `WebSocket`）。SDK 客户端零第三方依赖；运行 DSH 插件测试前在根目录 `npm install` 安装测试用 devDependency。

| npm run | 用途 |
| --- | --- |
| `daemon` | 启动本地 daemon（默认 `127.0.0.1:17861`） |
| `smoke` | 端到端驱动 daemon；会改变服务状态，默认连 17861，可用 `BASE` 指定实例 |
| `startup-check` / `api-check` / `hardening-check` | daemon 启动配置、上报校验、请求上限/SSE 清理 |
| `sdk-check` | SDK 客户端单元测试与临时 daemon 集成 |
| `dsh-check` / `dsh-pack-check` | DSH 插件事件映射、配置、临时 daemon 集成与独立打包验证（不修改真实 DSH profile） |
| `gpu-check` / `gpu-check:real` | GPU 解析与失败关闭；带 `--real` 时调用本机 `nvidia-smi` |
| `gpu-daemon-check` | daemon 的 GPU 自动采样与关闭模式，需 `nvidia-smi` |
| `live-check` / `gpu-hud-check` | lab 的 live/离线/GPU 行验证；需浏览器在本机 9222 提供 CDP，`gpu-hud-check` 可自启浏览器 |
| `shot` / `probe` / `spike-check` | CDP 截图、自动演示采样与早先的 WE 探针 |

daemon 默认只绑定回环地址，校验 Origin，仅接收有限字段的聚合上报；不读提示词或凭据。协议、环境变量与详细验证记录见 [server/README.md](server/README.md)、[sdk/README.md](sdk/README.md)、[dsh-plugin/README.md](dsh-plugin/README.md)。

## 已知限制

- 正式 Q 页目前只服务 DSH 一个真实数据来源。多智能体统一数据契约、精确 `activeCount`、额度余额都未实现，也没有用假字段填充；未来方向与启动条件见 ROADMAP。
- GPU 温度只走 `nvidia-smi`；AMD iGPU、云端推理、采集关闭、采集过期或子进程不可启动时没有有效 GPU 温度，页面显示 `—` 或回落到应用上报值。`power.draw` 等不可用字段保持空值。
- Q 页动效偏好只在同源页面间同步；不同浏览器配置或端口各自独立。系统 `prefers-reduced-motion` 会关闭持续动画。
- 正式 Q 页未在真实 Antigravity Aux Pane 内实测；已实测的是真实 Chrome 桌面窗口中的 Q 页、根动效开关及真实 DSH 数据。无头 Chrome 仅用于布局和交互回归，不等同于桌面宿主验证。
- lab 的波纹是按 tps 估算的视觉，不是逐 token 事件；lab 的颜色、焦散丝与雨滴已对齐 Q 版验收视觉，不继续扩大视觉打磨范围。

## 目录

```text
liquid-ai-hud/
  README.md / PLUGIN.md / ROADMAP.md
  package.json / plugin.json
  sidecars/liquid_hud/
    sidecar.json              # Antigravity Aux Pane 入口
    server.mjs                # 仅 GET/HEAD 的现有静态服务
    web/index.html            # 根页面：唯一动效开关
    web/motion-preference.js  # 同源视觉偏好（不经过 daemon）
    web/q/index.html          # Q 版独立只读 HUD
  lab/                        # 可写模拟/调试台与验收截图
  server/                     # daemon、GPU 采集、协议与检查
  sdk/                        # Node SDK 与测试
  dsh-plugin/                 # DSH Host 桥接插件、自包含 SDK 与配置页
  spike/                      # 早先壁纸/WE 探针，不是当前运行依赖
  tools/                      # CDP 截图、探针与 lab 检查
```

MIT License。
