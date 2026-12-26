# Liquid AI HUD

当前正式界面是 **Q 版只读 HUD**，由现有 Antigravity sidecar 的静态服务提供，消费 DSH daemon 的真实事件流。下面同时保留独立 lab（视觉与状态调试）和 daemon 的使用说明；Antigravity 插件的安装与侧栏说明见[插件说明](PLUGIN.md)。

当前五步路线及“（future）Windows 任务栏环境 HUD”未来方向，见 [ROADMAP.md](ROADMAP.md)。

## Q 版正式 HUD

1. 先启动 daemon（`npm run daemon`，默认 `http://127.0.0.1:17861`），并让 DSH 的 HUD 插件上报真实活动；接入方式见 [server/README.md](server/README.md) 与 [dsh-plugin/README.md](dsh-plugin/README.md)。
2. 启动现有 sidecar：在 `sidecars/liquid_hud` 目录运行 `node server.mjs`（默认 `http://127.0.0.1:4173`，也可用 `PORT` 指定端口）。
3. 在独立标签页打开 `http://127.0.0.1:4173/q/`。默认只读订阅 `http://127.0.0.1:17861/events`；需要别的 daemon 地址时加 `?daemon=http://127.0.0.1:端口`。
4. 需要暂停液态动效时，在 Antigravity Aux Pane 打开同一个 sidecar 的根地址 `http://127.0.0.1:4173/`，那里只有一个动效开关。它和 Q 页必须同源：两者用本机 `localStorage + BroadcastChannel` 同步偏好，不新增服务、不经过 daemon、不写 daemon 状态。直接打开 `file://` 或换端口不会共享这个偏好。

Q 页只呈现真实读数：状态、累计估算 tokens、吞吐 tps、queue、GPU/上报温度和热层；`tokensTotal` 不是额度余额，`queue` 不是运行中的 Agent 数，无有效温度显示 `—`。daemon 断开并被判定离线后，旧读数和派生动效会清空，恢复连接自动续上。暂停开关只停止视觉动画，采集、读数、状态颜色、离线清理和自动重连都照常继续。

正式 Q 页没有任何调试按钮、模拟数据、写入调用或 `1–4` 快捷键；可写的 `?live=1` 调试台仍只在 [lab](lab/index.html) 中保留。

下面是 `liquid-ai-hud` 的 lab 第一阶段样机：**环境光背景的视觉与物理状态机**。默认纯前端模拟，可选接本地 daemon（`?live=1`）。

它不是监控面板。目标是让余光扫一眼就能读出：

- **状态色 + 流速**：AI 现在在待机 / 思考 / 流式输出 / 收束
- **波纹**：token 吞吐的快慢
- **暗部微暖**：持续热负载（不是瞬时占用）
- **冻结**：流式中断（stalled），水面停住、去饱和

背景里没有数字、表格、prompt、模型名。控制台只属于 lab，正式壁纸里不存在。

四个状态（本地截图）

---

## 跑起来

### npm 命令

daemon 支持 **Node.js 18 及以上**。工具与检查脚本统一要求 **Node.js 22 及以上**。CDP 脚本使用全局 WebSocket，hardening-check 使用 fetch 流式上传和 duplex: half。daemon、lab 和除 DSH 插件测试之外的检查不需要第三方 npm 依赖；运行 DSH 插件检查前，先在仓库根目录执行 `npm install` 安装测试用 devDependency `@deepseek-ai/schemastery`。

在项目根目录运行 `npm run daemon`，另开终端运行 `npm run smoke`。冒烟测试会改变服务状态，默认连接 http://127.0.0.1:17861，可用 BASE 指定测试实例。

| npm run 后的命令 | 用途与前提 |
| --- | --- |
| startup-check | 自启临时 daemon，验证端口占用、非法 HUD_PORT 和空白 HUD_HOST 的退出码 2 |
| api-check | 自启临时 daemon，验证 /api/report 的 body 校验（非对象 400） |
| hardening-check | 自启临时 daemon，验证 413、SSE 断开清理与异常后存活 |
| dsh-check | DSH 插件的事件映射/接线、Config 校验与浏览器端配置表单测试，以及真实临时 daemon 集成（需先在根目录 `npm install`；不需要 DSH profile） |
| dsh-pack-check | 打包 dsh-plugin 并安装到全新临时目录，补齐 DSH 提供的共享包后验证 volatile 默认配置、打包的客户端模块注册、导入与 `apply` |
| gpu-check | GPU 模拟测试，无需显卡 |
| gpu-check:real | 额外调用本机 nvidia-smi |
| gpu-daemon-check | 自启临时 daemon，验证 GPU 自动采集与关闭模式，需 nvidia-smi |
| live-check | 验证在线与离线状态，需先启动 daemon |
| gpu-hud-check | 自启 daemon 和 Chromium 浏览器，从 GPU 快照读取型号，可用 HUD_CHROME_PATH 指定浏览器 |
| shot -- URL out.png | 截取 lab 画面 |
| probe -- URL | 采样演示状态 |
| spike-check -- URL out.png | 运行 spike 页面探针 |

startup-check、api-check、hardening-check 和 gpu-hud-check 默认自动选临时 daemon 端口，可用 `HUD_CHECK_PORT` 覆盖。gpu-hud-check 的浏览器调试端口也默认自动分配，可用 `HUD_CHECK_CDP_PORT` 覆盖。两个变量均可设为 `0` 来自动选择。

live-check、shot、probe 和 spike-check 需要浏览器在本机 9222 端口提供 CDP。URL 含有 & 时请用引号包住整个 URL。

> PowerShell 里若 `npm` 被 ExecutionPolicy 拦住（`npm.ps1 cannot be loaded`），改用 `npm.cmd run ...`，或 `Set-ExecutionPolicy -Scope Process Bypass` 后重试。

直接双击 `lab/index.html`（Chrome / Edge 111+）。纯静态，无构建、无依赖。

| 操作 | 作用 |
| --- | --- |
| `1` – `4` | idle / thinking / streaming / done |
| `S` | 冻结 / 解冻（streaming 的 stalled 修饰符） |
| `Space` | 自动演示，约 22s 循环 |
| `H` | 收起 / 唤出控制台 |
| `F` | 全屏 |

自动演示的时间轴：idle → thinking → streaming（6→44 tokens/s）→ stalled → done → idle。热态在 stalled 段抬高温度，用来观察暖色层。

### 接真数据（可选）

先启动 daemon（见 [server/README.md](server/README.md)），再打开：

```
lab/index.html?live=1&daemon=http://127.0.0.1:17861
```

- HUD 显示 `live` / `connecting` / `daemon offline`
- 状态、tps、温度、排队、热层全部来自 `/api/snapshot` + SSE；stalled 由 daemon 判定，本地不再猜
- 有 NVIDIA 独显时 daemon 自己用 nvidia-smi 采温度，HUD 多一行 `RTX 5050 · 44°C · 0% · 0/8151 MiB`；热层优先用这个温度
- 1–4 按钮和键盘在 live 模式下会 `POST /api/report`，等于远程点 daemon
- daemon 断开 4s 后回落到 idle（不会停在最后一帧），恢复后自动接回
- `?demo=1` 仍是视觉回归模式；live 时不启动 demo

GPU 采集默认 `HUD_GPU=auto`（有独显就采，没有就静默关掉）；推理跑在云端或只想用 780M 时设 `HUD_GPU=off`，温度回落到上报值。

DSH Desktop 可以安装 `dsh-plugin/`（桥接逻辑在 Host 侧，订阅 agent 事件并通过 `/api/report` 上报；同包浏览器端提供 Plugins 行配置页，可编辑 `baseUrl` 与 `timeoutMs`；SDK 客户端已随包附带，可用 `npm pack ./dsh-plugin` 独立打包）；安装、映射规则、配置页与真机验证记录见 [dsh-plugin/README.md](dsh-plugin/README.md)。

### URL 参数

```
lab/index.html?state=streaming&tps=48&temp=86&queue=4&clean=1&instant=1
```

| 参数 | 说明 |
| --- | --- |
| `state=idle\|thinking\|streaming\|done` | 初始状态 |
| `tps=0..120` | 模拟 token 吞吐 |
| `temp=30..95` | GPU 温度 |
| `queue=0..12` | 排队深度 |
| `heat=0..1` | 直接设定热层（截图用；否则由 temp/queue 缓慢逼近） |
| `stall=1` | 立即进入 stalled |
| `demo=1` | 自动演示 |
| `clean=1` | 隐藏 HUD 和光标，用于录屏 |
| `hud=0` | 只隐藏 HUD，之后可按 `H` 唤出 |
| `instant=1` | 关闭 CSS 过渡/动画，用于截图和低动态检查 |
| `live=1` | 接本地 daemon（SSE）驱动 |
| `daemon=http://127.0.0.1:17861` | daemon 地址（配合 `live=1`） |

---

## 模型

### 离散状态层

| 状态 | 正式产品的触发条件（预定） | 视觉 |
| --- | --- | --- |
| `idle` | 10s 无活动 | 冷青、慢、低亮、几乎无波纹 |
| `thinking` | 请求已发、首 token 未到 | 蓝紫、略快、黏度高、稀疏波纹 |
| `streaming` | token 持续到达 | 亮青、快、波纹跟随吞吐 |
| `done` | 生成结束 | 绿色收束 + 一次大涟漪；lab 里保持，正式版 2–3s 后回 idle |
| `stalled` | **修饰符**：streaming 且 5s 无 token | 水面冻结、去饱和、变暗；不新增状态 |

### 连续负载层

| 输入 | 处理 | 输出 |
| --- | --- | --- |
| tokens/s | EMA 1.2s，每 8 token 一个涟漪，封顶 5/s，池 8 个 | 波纹频率 |
| GPU 温度 + 排队 | EMA 9s（daemon 侧 30s），只加暗部暖色 | 热层不透明度 |
| 状态 | 控制 motion 目标速度和响应时间 | 流速、黏度 |

温度优先取 daemon 的 nvidia-smi 采样（2.5s 一次）；没有新鲜值（没独显 / `HUD_GPU=off` / 采样过期）才用应用上报的 `temp`。

### 当前状态参数

| 状态 | `--glow` | water 透明度 | motion | viscosity | 基础波纹 |
| --- | --- | --- | --- | --- | --- |
| idle | `oklch(0.68 0.10 216)` | 0.64 | 0.42 | 0.88 | 0.03/s |
| thinking | `oklch(0.68 0.18 272)` | 0.74 | 1.05 | 0.96 | 0.12/s |
| streaming | `oklch(0.80 0.18 196)` | 0.84 | 2.60 | 0.22 | `tps / 8`，封顶 5/s |
| done | `oklch(0.76 0.17 162)` | 0.72 | 0.72 | 0.60 | 0 |

`viscosity` 不直接画出来。它控制速度向目标逼近的时间常数（0.35s + 2.0s × viscosity），以及波纹的扩散时长。所以 thinking 是“慢慢被拉动”，streaming 是“立刻响应”。

---

## 几个刻意的决定

**离散 / 连续分层。**
状态只改流速、黏度、基底色；温度和吞吐只调制暖层和波纹。这样状态切换不会带着热度和波纹一起跳。

**热色不做色相插值。**
冷水 `220` 直接插到暖橙 `65` 会经过绿色。热层是独立的暖色 overlay，用透明度交叉淡入；状态色本身都在冷色区间，`background-color` 直接过渡是安全的。

**波纹不逐 token 触发。**
先 EMA 吞吐，再按块触发，封顶 5/s、池 8 个。否则 100 tokens/s 会变成频闪。

**运动用 JS 状态机，不用 CSS 关键帧。**
改 `animation-duration` 会让相位跳变。现在速度按黏度缓动、stalled 平滑冻结，都是状态机里算的。

**背景不放数据。**
HUD 里的读数是 lab 工具；`clean=1` 后只剩环境光。正式壁纸的细节放浏览器 HUD / PiP。

**性能默认保守。**
动画只改 transform / opacity；渐变和 mask 是静态的；blob 不再逐个 `filter: blur()`。全屏 blend 层数控制在个位数。

---

## 已做的验证

- **状态色**：四个状态在 1920×1080 实拍下可区分（见上方对照图）。
- **自动演示**：CDP 真实时间轮询确认时间轴可达 idle → thinking → streaming → stalled → done → idle，并循环。
- **停滞后恢复**：从 stalled 点 streaming 会解冻；手动 stall 不会被自动恢复，自动 stall 在 tps 回升时恢复。
- **波纹池**：最多 8 个，动画结束即移除；页面长时间运行没有累积 DOM。
- **性能**：本机 AMD Radeon 780M（ANGLE / D3D11）无头 Chrome，1080p 和 4K 的 rAF 都约 165fps（无头模式不受 vsync 限制，只代表有富余）；软件渲染（`--disable-gpu`）1080p 约 20–23fps。真实浏览器里以 HUD 的 fps 读数为准。
- **reduced motion**：运动目标降到 15%，不生成波纹；状态仍靠颜色可读。
- **截图/录屏**：`clean=1` + `instant=1`，HUD `display:none`，不会残留半透明面板。
- **live 模式**：`tools/live-check.mjs` 11/11 —— SSE 连上、thinking/streaming/done 跟随 daemon、done 2.5s 回 idle、daemon 不可达 4s 回落 idle。
- **GPU 采集**：`server/tools/gpu-check.mjs` 12/12（单元）+ 13/13（`--real`，真机读到 `RTX 5050 · 44°C · 0/8151 MiB · 3.6W`）；`gpu-daemon-check.mjs` 8/8（GPU 采样优先于上报温度、`off` 回落到上报值）；`tools/gpu-hud-check.mjs` 7/7（HUD 行显示 `RTX 5050 · 44°C · 0% · 0/8151 MiB`，见 live-gpu.png（本地截图））。
- **daemon 健壮性**（2026-12-15）：`startup-check` 6/6（端口占用、非法 `HUD_PORT` 和空白 `HUD_HOST` 均退出 2）、`api-check` 14/14（非对象 body 400、外部 Origin 403）、`hardening-check` 7/7（定长和分块 100 KiB body → 413、SSE 断开清理、慢客户端超限移除、进程存活）。

---

## WE fetch spike（2026-11-21）

Wallpaper Engine 2.8.42 的 Web 壁纸实测可行：CEF 是 Chromium 146，`fetch` 与 `EventSource` 都能访问 `127.0.0.1`，`oklch` / `color-mix` / `backdrop-filter` 全部支持，壁纸按 2560×1600 物理像素、dpr 1 渲染。

细节和复现见 [spike/README.md](spike/README.md)，实拍见 desktop-wallpaper.png（本地截图）。

---

## Daemon（核心版 + GPU 采集，2026-11-21）

`server/daemon.mjs` 跑在 `127.0.0.1:17861`：上报 API、快照、SSE、状态机（token → streaming、5s → stalled、done 2.5s → idle、thinking 10s → idle），以及 nvidia-smi GPU 采集（`HUD_GPU=auto|nvidia|off`）。`server/tools/fake.mjs` 端到端 13/13，`gpu-check` 12/12（单元）/ 13/13（`--real`）+ `gpu-daemon-check` 8/8 + `gpu-hud-check` 7/7 全过。

lab 已接（`?live=1`），SDK 还没做。协议、环境变量和验证见 [server/README.md](server/README.md)。

---

## Phase 1 验收方法

建议按这个顺序看，别只看静止图：

1. **1m / 3m 识别**：隐藏 HUD，随机切四态，每次瞥 2 秒，问“现在是什么状态”。20 次；目标 1m ≥90%，3m ≥75%。
2. **旁光干扰**：屏幕旁边放一段文本，读 60 秒；自评“被背景抢走注意力”1–5 分，目标 ≤2。
3. **夜间**：关灯、屏幕亮度 30%，看是否有刺眼亮斑；重点看 streaming 的高光区。
4. **色盲**：用 deuteranopia / protanopia 模拟看一遍；状态不能只靠色相，流速、亮度、波纹要能补位。
5. **reduced motion**：系统开启“减少动态效果”，确认没有波纹、运动很慢，但颜色仍然变化。
6. **性能**：HUD 打开看 fps；1080p 和 4K 各看 60 秒；同时开 Chrome 任务管理器看 CPU/GPU。
7. **长跑**：自动演示循环 10 分钟，确认内存不涨、波纹节点不累积。

通过标准不是“好看”，是：**不抢注意力，但需要时能一眼读出状态。**

---

## 已知限制

- `viscosity` 目前是运动惯性 + 波纹时长，不是真正的 gooey 粘连。若最终视觉需要水滴合并/拉丝，phase 2 再加 SVG `feGaussianBlur` + `feColorMatrix`。
- 热态触发用的是温度和排队，**不是 VRAM 占用率**。本地模型吃满显存是常态，用占用率会导致壁纸长期琥珀色。GPU 利用率（`utilPct`）只显示在 HUD，不进热层。
- GPU 采集只走 `nvidia-smi`：AMD 780M 和云端推理不参与温度，靠 `queue` 兜底；`power.draw` 在某些卡上返回 `N/A`，解析成 `null`。
- 波纹是模拟的：按 tps 估算，不是真实 token 事件。接 daemon 后应改成按实际 chunk 事件。
- `done` 在 lab 里保持，方便观察；正式版应 2–3s 后自动回落 idle。
- 焦散线在低亮度显示器上可能像细线框；不需要时把 `.scene` 的 `--caustic-opacity` 设为 `0` 即可，或直接删掉 `<svg class="caustics">`。
- 宿主已实测：WE 2.8.42 的 Web 壁纸是 Chromium 146，`oklch()` / `color-mix()` 可用（见 [spike/README.md](spike/README.md)）。换成其他宿主（Lively 等）时仍需重测。
- daemon、lab live（`?live=1`）、GPU 采集（nvidia-smi）已通；SDK 未做；4K 只在无头 Chrome 里验证过。
- 无头模式的 fps 不受 vsync 限制，不能当成“真实 4K 60fps”的承诺。

---

## 下一步

1. **你看一遍四态**：1m / 3m，给“太亮 / 太暗 / 太抢 / 认不出”的具体反馈，定第一眼签名方向。
2. **WE fetch spike** ✅ 2026-11-21 通过：WE Web 壁纸可访问 `127.0.0.1`，fetch / SSE 正常，详情见 [spike/README.md](spike/README.md)。
3. **daemon + SSE** ⏳ 核心、lab live、GPU 采集已通（`fake.mjs` 13/13、`live-check.mjs` 11/11、`gpu-check` 12/12（单元）/ 13/13（`--real`）+ `gpu-daemon-check` 8/8 + `gpu-hud-check` 7/7）；剩：Python/Node SDK。
4. **Python / Node SDK**：两行接入，失败开放，100ms 合并。

---

## 文件

```
liquid-ai-hud/
  README.md
  package.json          # npm 命令入口（daemon / smoke / 各类检查）
  lab/
    index.html          # 场景 + lab HUD
    lab.css             # 状态令牌、水层、热层、焦散、HUD
    lab.js              # 状态机 / 负载模拟 / 运动引擎 / 自动演示
    shots/
      states-2x2.png    # 四态对照
      final-*.png       # 单态实拍
      live-streaming.png # live 模式（daemon 驱动）
      live-offline.png   # daemon 断开回落
      live-gpu.png       # live + GPU 采集（HUD 显示温度/占用）
  tools/
    cdp.mjs             # 共享 CDP 客户端（connect / evaluate / waitFor / screenshot）
    shot.mjs            # CDP 真实时间截图（支持 4K）
    probe.mjs           # CDP 轮询自动演示时间轴
    contact_sheet.py    # 拼四态对照图（Pillow）
    live-check.mjs      # live 模式端到端检查（11/11）
    gpu-hud-check.mjs   # GPU 行在 HUD 里的显示检查（7/7）
  spike/
    README.md           # WE fetch spike 结论与复现
    daemon.mjs          # CORS + /state + SSE + /report 回传
    wallpaper/          # WE Web 探针工程
    tools/check.mjs     # CDP 加载任意 URL（含 file://）抓 __probe
    reports.jsonl       # 两次回传原始记录
    shots/              # file-probe / desktop-wallpaper 实拍
  server/
    daemon.mjs          # 本地状态 / 快照 / SSE 服务（核心版）
    gpu.mjs             # nvidia-smi 采集器（auto / nvidia / off）
    tools/fake.mjs      # 端到端驱动与断言（13/13）
    tools/startup-check.mjs    # 启动与配置错误（退出码 2）
    tools/api-check.mjs        # body 校验（非对象 400）
    tools/hardening-check.mjs  # 413、SSE 清理、异常存活
    tools/gpu-check.mjs # 解析 / 新鲜度 / 失败关闭，--real 走真机（13/13）
    tools/gpu-daemon-check.mjs # daemon 集成：auto 优先、off 回落（8/8）
    README.md           # API、状态机、GPU 环境变量说明
```

QA 工具需要 Chrome 远程调试：

```powershell
# 终端 A：起一个无头 Chrome（GPU）
chrome --headless=new --use-angle=d3d11 --remote-debugging-port=9222 ^
  --user-data-dir=.\liquid-ai-hud\.chrome-qa about:blank

# 终端 B：截图 / 轮询
node .\liquid-ai-hud\tools\shot.mjs "file:///D:/dsh-buliding/liquid-ai-hud/lab/index.html?state=streaming&tps=48&clean=1" out.png 5000 1920 1080
node .\liquid-ai-hud\tools\probe.mjs "file:///D:/dsh-buliding/liquid-ai-hud/lab/index.html?demo=1&instant=1" 24000 500
```

当前目录是独立样机，之后整体搬进正式 `liquid-ai-hud` 仓库（`lab/` 保留为视觉回归页）。
