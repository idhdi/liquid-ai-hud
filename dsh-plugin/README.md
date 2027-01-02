# Liquid AI HUD — DSH bridge

这是一个 DSH 插件 bundle：**桥接逻辑始终在 Host 侧**，只观察 DeepSeek Harness 的 agent 事件，并沿用 `POST /api/report` 上报给本机 Liquid AI HUD daemon，不写会话日志、不改 agent 决策。同包的浏览器端 `client.js` 只负责 **Plugins → Liquid AI HUD 状态桥接 → 配置** 页面，编辑该行的 `baseUrl` 与 `timeoutMs`。已在 DSH Desktop `0.3.0-rc.1` 的 `desktop` profile 中安装并验证，见下方「真机验证」与「Plugins 配置页验证」；SDK 客户端随包附带，可以独立打包安装。

## 安装

### 本地目录（开发 / 当前真机验证方式）

在 DSH Desktop 的 **Plugins** 页添加 `dsh-plugin/` 的绝对路径，或通过 `plugin_manager` 的 `install_bundle` 传入该目录。目录安装会链接检出目录。

### 独立 tarball

在仓库根目录：

```powershell
npm.cmd pack ./dsh-plugin
```

会生成 `liquid-ai-hud-dsh-<版本>.tgz`。把 `.tgz` 的绝对路径交给 DSH 的插件安装入口（**Plugins** 页或 `plugin_manager` 的 `install_bundle`）即可安装到 profile。`dsh-plugin/package.json` 的 `files` 已包含 Host 入口、浏览器端 `client.js`、随包 SDK 客户端 `vendor/hud-client.mjs` 等运行时文件；运行时不再读取仓库里的 `sdk/` 或任何 `../` 路径，也没有运行时 npm 依赖或安装脚本。

## 行为

订阅的事件（均通过 `ctx.on` 注册，卸载时移除）：

| DSH 事件 | 映射 |
| --- | --- |
| `agent/status` `running` | `thinking` |
| `agent/status` `idle` | 该 agent 结束；所有 agent 都停后发送一次 `done` |
| `agent/assistant-stream` `chunk` `reasoning-delta` | 保持 `thinking`，不计 token |
| `agent/assistant-stream` `chunk` `text-delta` | 计入估计 token 并进入 `streaming` |
| `agent/assistant-stream` `chunk` `tool-call-delta` | 参数增量计入估计 token 并进入 `streaming` |
| `agent/assistant-stream` `end` | 先等约 300ms；若 agent 仍 busy（工具阶段）降为 `thinking`，若随后收到 `idle` 则直接 `done`，避免完成前闪一下 thinking |
| `agent/error` | 流失败时 DSH 先关闭 assistant stream（`finish`/`end`），随后发 `error` 与 `idle`。若错误到达时桥接仍在 streaming，会安排延迟 settle；真实顺序下随后到达的 `idle` 直接以一次 `done` 收尾，因此表现为 `streaming → done`，已收到的部分文本 token 保留。 |
| `agent/disposed` | 从活跃集合移除；若该 agent 仍 busy 则按完成收尾。内置 `agent-loop` 先取消并等待 `idle`，之后才发出 `disposed`，所以正常路径下记录已在 `idle` 移除；繁忙分支是给自定义注册表/异常顺序保留的防御路径。 |

- 多会话：取所有活跃 agent 的聚合。任一在流式就是 `streaming`，否则任一 busy 就是 `thinking`，全部结束且有待收尾的运行则发一次 `done`。
- 心跳：任一 agent 仍 busy 且 HUD 处于 `thinking` 时，每 5 秒重报一次 `thinking`，避免 DSH 长时间工具调用/推理期间 daemon 的 10 秒 `thinking` 超时把 HUD 打回 `idle`。进入 `streaming` 或结束时停止心跳，停顿交给 daemon 的 `stalled` 判定。
- token 是**估计值**，只用于 HUD 波纹/TPS，不是计费口径：CJK 等宽字符按 1 token/字，其余每 4 个字符计 1 token，小数余量跨 chunk 累计。`usage` chunk 暂未使用。
- 卸载插件时如果 HUD 仍在 `thinking`/`streaming`，会立刻上报 `idle`，避免残留状态一直等到 daemon 超时。
- 上报完全异步且静默失败；回调全部包在 `try/catch` 里。daemon 没开不影响 DSH。

## 配置

插件导出 `Config`（Schemastery），供 DSH 在激活前校验。字段与默认值：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `baseUrl` | `http://127.0.0.1:17861` | 只接受 http(s) 回环源：`127.0.0.1`、`localhost` 或 `[::1]`，可带 0–65535 端口以及路径/查询/片段；带用户名/密码或非回环主机会被拒绝。`apply` 会归一到 `origin`。 |
| `timeoutMs` | `1000` | 单次上报超时，必须是 50–30000 的数字；`apply` 会向下取整。 |

- `Config` 会为缺省值填充默认值，并拒绝越界、非回环或带凭据的配置。
- `apply` 仍保留运行时校验：绕过 schema 直接传入非法值时，会打印警告并回退默认值。
- 两个字段都声明为 `.volatile()`：Loader 把它们解析成稳定引用，运行中修改会通过 `loader/volatile-update` 更新引用而不重新挂载插件。`apply` 每次从引用 `.get()` 当前值；配置变化时在同一个插件实例内更换底层 HUD 客户端，桥接状态与 token 计数保持连续。`baseUrl` 变化时会先让旧 daemon 退出活动状态；只改超时时不会向当前 daemon 发送多余的 `idle`。
- 配置页由同包浏览器端 `client.js` 提供，注册到 `plugins.row.config`，key 为 `liquid-ai-hud-dsh#liquid-ai-hud-bridge`。在 **Plugins** 中打开 **Liquid AI HUD 状态桥接** 的组件行，点击 **配置** 即可编辑；表单通过 Plugins 页面提供的 `form`（来自 `configForms`）读取已接受的 `value`、`revision`、`writable`，并通过 `form.mutate(ops, expectedRevision)` 原子保存。
- 配置页校验比 schema 更严格，避免写入“校验通过但实际不生效”的边界值：`baseUrl` 只接受 http(s) 回环**源**（`127.0.0.1`、`localhost` 或 `[::1]`，可带端口；不接受路径、查询、片段、凭据或端口 `0`），保存时归一到 `origin`；`timeoutMs` 接受 50–30000 的数字，小数保存时向下取整。非法输入会在字段下方显示原因并禁用保存；Host 拒绝或版本冲突时保留草稿并显示错误，可用 **放弃更改** 重新载入已接受的值。
- 每个与默认值不同的字段旁会出现 **恢复默认值**。它会把默认值暂存到草稿，点击 **保存** 后生效；如果 Host 判断值与继承层相同，会移除 profile 中的覆盖条目。仍可直接在 `cordis.patch.yml` 或 profile patch 中手写配置，这些值走 schema 与 `apply` 的运行时校验。

## 沙盒验证（第 1 层）

首次运行前先在仓库根目录执行 `npm.cmd install`，安装测试用的 devDependency `@deepseek-ai/schemastery`。插件包本身不声明这个运行时依赖；DSH 会把自带的 Schemastery 提供给 profile 插件。

在仓库根目录：

```powershell
npm.cmd run dsh-check
```

或分开跑：

```powershell
node --test dsh-plugin/test
node dsh-plugin/tools/live-check.mjs
```

- `dsh-plugin/test/bridge.test.mjs`：用合成帧和假 HUD 客户端检查状态映射、token 估计、多 agent 聚合、`thinking` 心跳、异常与卸载清理。
- `dsh-plugin/test/apply.test.mjs`：用假 Cordis context + 本地 stub HTTP 服务，验证事件注册、SDK 上报顺序、`volatile` 配置变化后重指向新 daemon（旧 daemon 收到 `idle`）和 cleanup。
- `dsh-plugin/test/config.test.mjs`：验证 `Config` 的 volatile 引用、默认值、回环 URL 与超时范围校验，以及 `apply` 对直接传入非法值（含 `NaN`）的运行时回退。
- `dsh-plugin/test/client.test.mjs`：在 Node VM 中加载浏览器端 `client.js`，验证懒加载工厂 id、`plugins.row.config` 的注册/注销、中英文词条，以及 `baseUrl`/`timeoutMs` 校验、保存计划、默认值恢复和表单快照读取。
- `dsh-plugin/test/vendor-sync.test.mjs`：校验随包副本 `vendor/hud-client.mjs` 与 `sdk/index.mjs` 一致，防止两边漂移。
- `dsh-plugin/tools/live-check.mjs`：自启临时真实 daemon（随机回环端口），用假 context 注入合成事件，从真实 SSE `/events` 验证 `thinking → streaming → done`、`tokensTotal` 和卸载清理。

这三层都不安装到 DSH profile，也不会读写真实会话。

## 打包验证（第 1 层）

在仓库根目录：

```powershell
npm.cmd run dsh-pack-check
```

- `npm pack` 在临时目录生成插件 tarball（当前 10 个文件），并确认 tarball 包含 `index.js`、`client.js`、`bridge.js`、`vendor/hud-client.mjs`、`cordis.patch.yml`、两个 locale、`icon.svg`、`README.md` 和 `package.json`。
- 把 tarball 安装到一个全新的临时目录，用裸包名 `import('liquid-ai-hud-dsh')` 导入，检查 `Config({})` 的 volatile 默认引用和打包后的 `client.js` 能注册模块工厂，并在只提供 `on` / `effect` 的最小 Cordis 替身上调用 `apply`，确认注册了 4 个 agent 事件、`loader/volatile-update` 并返回 cleanup。
- 探针目录会从仓库根的开发依赖拷贝 `@deepseek-ai/schemastery` 和 `@deepseek-ai/cosmokit`，模拟 DSH 运行时对 profile 插件的共享包解析；插件 tarball 自身不携带也不声明这两个运行时依赖。
- 该检查不使用真实 DSH profile，也不启动 DSH。

## 全新 DSH profile 打包安装验证（2026-12-20）

- 环境：DSH `0.3.0-rc.1`，使用隔离的临时 `DSH_HOME` 和全新 profile `hud-verify`；没有使用或修改 `desktop` profile。
- 执行 `dsh plugin --profile hud-verify add --offline --ignore-scripts <tarball>`，pnpm `11.28.5` 安装成功。profile 清单的 `dependencies` 记录了 `liquid-ai-hud-dsh` 的 tarball spec，`dsh.profile.bundles` 包含 `liquid-ai-hud-dsh`。
- 在 profile 目录用 Node `24.22.3` 执行 `import('liquid-ai-hud-dsh')`，解析到该 profile 的 `node_modules/liquid-ai-hud-dsh/index.js`；`apply` 注册了 4 个事件监听器并返回 cleanup 函数。
- `dsh --profile hud-verify --dump-config` 的输出包含 `# == liquid-ai-hud-dsh`、`id: liquid-ai-hud-bridge` 和 `name: liquid-ai-hud-dsh`，确认 DSH 能组合该 bundle 行。
- 验证后清理了临时 profile 和验证产生的 pnpm 缓存；真实 `desktop` profile 的 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`、`cordis.yml`、`pnpm-workspace.yaml` 的 SHA-256 在验证前后一致。

### Config schema 验证（2026-12-20）

- 重新打包并安装到隔离 `DSH_HOME` 的全新 `hud-verify` profile；profile 的 `node_modules` 里只有 `liquid-ai-hud-dsh`，没有 `@deepseek-ai/schemastery`，DSH 的运行时解析直接为插件提供了它。
- `dsh --profile hud-verify --dump-config-schema` 的输出中，`liquid-ai-hud-dsh` 条目为 `status: "schema"`、`id: liquid-ai-hud-bridge`；投影的 `baseUrl` 包含默认值和回环 URL `pattern`（`x-cordis.patternFlags: "u"`），`timeoutMs` 包含默认值、`minimum: 50`、`maximum: 30000` 和字段说明。
- 该命令退出码为 1，来自 profile 中一条无关的既有诊断（`/60 config/skillsUrls/items` 的 transform 无法投影）；`liquid-ai-hud-dsh` 自身没有诊断。
- 该次只验证了 schema 投影，当时插件仍是 Host-only，因此不能证明有配置表单；后续的浏览器端注册与配置页验证见下方「Plugins 配置页验证（2026-12-20，issue #14）」。
- 本次验证只使用隔离 `DSH_HOME`，没有对真实 `desktop` profile 执行安装或修改操作。

## 真机验证（第 2 层，2026-12-19）

- 环境：DSH Desktop `0.3.0-rc.1`（`desktop` profile），HUD daemon 监听 `127.0.0.1:17861`（`HUD_GPU=off`）。插件用 `plugin_manager install_bundle` 以本地目录 link 安装，返回 `application: applied`、`warnings: []`；profile 行 `include:liquid-ai-hud-bridge` 存在。
- 真实事件：本会话和真实 subagent 的 `agent/assistant-stream` 都驱动了 daemon。subagent 纯文本输出期间，SSE 记录到 `thinking → streaming`，`tokensTotal` 从 599 增至 1255（+656）；本会话的工具调用同样触发 `streaming` 和 token 计数。
- 完整收尾（本地时间 2026-12-19）：一轮结束后 SSE 在 13:43:08.275 收到 `done`，13:43:10.853 回到 `idle`，间隔约 2.58s，符合 daemon 的 2.5s `done → idle` 超时。
- 心跳：真机长工具等待时曾观察到 daemon 的 10s `thinking` 超时把状态打回 `idle`；加入 5s 心跳并重新加载插件后，连续 13s 无事件仍保持 `thinking`（`since=13167ms`）且未再出现该超时。
- 回归（2026-12-20）：`npm.cmd run dsh-check` 单元/接线测试 23/23、真实临时 daemon 集成 2/2。
- 资源检查：manifest 导出、`locale/en.json`、`locale/zh.json`、`icon.svg`（1956 字节有效 SVG）均通过；从 profile 目录 `import('liquid-ai-hud-dsh')` 能解析到 `index.js` 的 `apply`。
- 打包检查（2026-12-20）：`npm.cmd run dsh-pack-check` 通过；tarball 共 10 个文件，包含 `client.js`，在全新临时目录安装后可裸包名导入、验证 volatile 默认值、加载打包的客户端模块工厂并调用 `apply`，不依赖 `../sdk`。
- 全新 profile 安装（2026-12-20）：tarball 已安装到隔离的 `DSH_HOME` / `hud-verify` profile 并验证导入、`apply` 与 `--dump-config`；真实 `desktop` profile 未被改动。

### 多 agent 聚合与卸载验证（2026-12-20，issue #8）

- 环境：真实 DSH Desktop `0.3.0-rc.1` 的 `desktop` profile，已有本地目录 link 安装的 `include:liquid-ai-hud-bridge`（`moduleName: liquid-ai-hud-dsh`），处于 `enabled: true` / `fiberPhase: active`。验证时启动临时 HUD daemon（`HUD_GPU=off`，监听 `127.0.0.1:17861`），用只读客户端抓取 `/events`。验证后 daemon 和抓取任务均已关闭，`17861` 无监听，临时抓取脚本和日志已删除；HUD 条目仍为 `enabled: true` / `active`，未修改 `cordis.patch.yml` 或其他插件。
- 多 agent 聚合：主 agent 运行期间启动两个真实 subagent：`hud-stream` 输出约 120 词的文本，`hud-sleep` 先等待 6 秒再回复。SSE 在 `2026-12-20T08:21:35Z`–`08:22:11Z` 记录到多次 `thinking ↔ streaming` 切换；`tokensTotal` 从抓取开始时的 491 增至 1362（子 agent 输出阶段约 639→1247）。两个 subagent 结束后主 agent 仍在运行，daemon 保持 `thinking`，期间没有出现 `done`，说明子 agent 收尾没有提前结束整轮。
- 唯一一次 `done` 与回落：上一轮结束时，daemon 日志在 `2026-12-20T08:26:32.288Z` 记录一次 `state=done (report)`；SSE 的 `done` 段为 seq 514–517 的 3 个连续快照（约 2.5s 脉冲），随后在 `08:26:34.977Z` 记录 `state=idle (done→idle)`，间隔约 2.69s。直到下一轮开始前的 67 个快照均为 `idle`，`tokensTotal` 保持 2483。即两个 subagent 先结束、主 agent 最后结束时只观察到一个连续的 `done` 脉冲。
- 卸载清理：通过 `plugin_manager set_plugin` 临时关闭 `include:liquid-ai-hud-bridge`，返回 `changed: true`、`application: applied`、`warnings: []`。约 1 秒内 SSE 从 `thinking` 降到 `idle`（`08:23:10.543Z`，seq 221）；随后约 62 秒内的 60 个快照全部为 `idle`，`tokensTotal` 保持 1362，主 agent 仍在活动但 HUD 不再收到其事件。
- 重新启用：再次通过 `plugin_manager set_plugin` 启用同一插件，返回 `changed: true`、`application: applied`。条目恢复为 `enabled: true` / `fiberPhase: active`；约 2.4 秒内 SSE 恢复 `thinking → streaming`，`tokensTotal` 从 1362 增至 1453，确认监听器重新注册并恢复上报。
- 阶段性记录：当日上午仍列有未覆盖项；当日下午补做了真实流错误顺序、`disposed` 清理与 HMR 热重载，见下一小节。原合成测试继续覆盖自定义注册表/异常顺序下的防御分支。

#### 后续补充：真实流错误、disposed 与热重载（2026-12-20）

- 真实流错误环境：隔离 `DSH_HOME` 下的 `headless` profile，DSH `0.3.0-rc.1`，安装当前 `main` 的 tarball；另装一个只用于 QA、同步记录事件名的临时观察插件。通过 DSH 自带的 DeepSeek Messages 适配器和 `DEEPSEEK_BASE_URL` 指向本地 mock `/v1/messages`：先返回正常 `message_start` 与 52 字符的 `text_delta`，约 700ms 后发送 in-band `invalid_request_error`。该次 DSH 退出码为 1，`stderr` 为 `dsh: INVALID_REQUEST: QA injected mid-stream provider error`，`--json` 的 `final.reason.kind` 为 `error`。为避免混入仍在真实 Desktop 中运行的 HUD 插件上报，隔离 profile 配置为专用 `http://127.0.0.1:17862`，不使用默认 17861。
- DSH 原始事件顺序（观察插件同步记录，UTC）：`agent/status running` 11:35:33.545 → `assistant-stream start` 33.597 → `block-start`/`text-delta`（52 字符）33.621 → `finish` 34.331 → `end` 34.332 → `agent/error`（`LlmError`、`INVALID_REQUEST`）34.333 → `agent/status idle` 34.334 → `agent/disposed` 34.347。
- 同一轮隔离 HUD daemon（`HUD_GPU=off`、17862）日志与 SSE：11:35:33.557 `thinking`（`tokensTotal=0`）→ 33.622 `streaming`（`tokensTotal=13`，即 52/4 向下取整）→ 34.335 一次 `done`（`report`，13）→ 36.886 `idle`（`done→idle`，约 2.55s）。`streaming` 后直接 `done`，没有出现 `thinking`，全程一个连续 `done` 脉冲，最终 `tokensTotal=13`。这与之前的预期不同：DSH 0.3.0-rc.1 在流错误前已经发出 `finish`/`end`，并在 `agent/error` 后紧接 `idle`；桥接记录已在 `end` 时退出 streaming，`error` 不再改变状态，`idle` 直接收尾。`bridge.test.mjs` 新增测试锁定该真实顺序；原“延迟 `idle` 时由 settle 降为 thinking”的测试保留给自定义事件源。
- `agent/disposed`：上轮真实探针在 `idle` 后约 13ms 收到该事件，此时桥接已在 `idle` 删除记录，没有额外上报。DSH `dsh-agent-loop` 的销毁顺序是 `cancel({ kind: 'disposed' })` → 等待 `whenIdle()`（发出 `idle`）→ 注销并发出 `agent/disposed`；因此“仍 busy 时由 `disposed` 直接发 `done`”的分支在 `0.3.0-rc.1` 内置 driver 下无法单独观测，仅由 `bridge.test.mjs` 的合成测试覆盖。
- 源码热重载：隔离 `DSH_HOME` 下的临时 web profile `hmrqa` 通过目录链接指向 QA 专属插件副本（不链接仓库工作树；副本仅在隔离环境加了 apply/cleanup 标记），并把 HUD 指向专用 `http://127.0.0.1:17863`。首次 apply 注册 5 个监听。修改副本源码后更新隔离 profile 的 patch 触发一次重组，走 HMR 的 linked-package 重载路径：同一进程 pid 26288 在 11:37:50.357 进入并完成旧实例 cleanup（`removedListeners: 5`），11:37:50.469 重新 apply，50.470 注册 5 个监听并带有 `build: 2` 标记，证明旧监听已清理且新源码已在同一进程生效，无需重启。该 profile 的 HMR `root` 为默认值，不直接监听源码文件；本次是“源码变化 + profile 重组”触发的真实热重载，不是文件保存后自动重载。

### Plugins 配置页验证（2026-12-20，issue #14）

- 实现：`baseUrl`、`timeoutMs` 改为 `.volatile()` 字段；`apply` 读取稳定引用的 `.get()`，监听 `loader/volatile-update` 并在同一插件实例内更换 HUD 客户端（`baseUrl` 变化时先向旧 daemon 发 `idle` 并关闭旧客户端）。`package.json` 增加 `./client` 导出、`files` 中的 `client.js` 与 `dsh.client`（`platform: web`）；`client.js` 向 `plugins.row.config` 注册 key `liquid-ai-hud-dsh#liquid-ai-hud-bridge`，用 `ctx.configForms` 的 slot `form` 读取快照并保存。
- 隔离 UI 环境：DSH `0.3.0-rc.1`，`DSH_HOME` 指向工作区内临时目录，使用全新 `web` profile；从本分支重新 `npm pack` 的 tarball 安装（10 个文件）。`--dump-config-schema` 已投影出 `x-cordis.volatile: true`、`baseUrl` 默认值/pattern 与 `timeoutMs` 默认值/50–30000 范围；命令退出码 1 来自该默认 web profile 中其他条目的既有诊断，HUD 条目本身已有投影定义。该隔离 profile 无 API key/会话，只用于配置页 UI 与保存链路验证。
- 隔离 UI 默认值：在 Plugins → **Liquid AI HUD 状态桥接** → **配置** 打开页面，显示 `http://127.0.0.1:17861`、`1000` 和两条默认值/约束说明；初始 **保存** 禁用。
- 隔离 UI 非法输入：输入远端 `http://example.com:17861` 和超时 `10` 后，两个输入均标记 `aria-invalid=true`，字段下分别显示「仅支持本机回环地址：127.0.0.1、localhost 或 [::1]。」和「请输入 50 到 30000 之间的数字。」，**保存** 保持禁用，且隔离 profile 的 `cordis.patch.yml` 字节不变。
- 隔离 UI 保存与归一化：输入 `http://127.0.0.1:17862/` 和 `2500.9` 保存后显示 `已保存。`，页面读回 `http://127.0.0.1:17862` 与 `2500`；隔离 `cordis.patch.yml` 新增 HUD 覆盖条目，值为归一化后的 `baseUrl: http://127.0.0.1:17862`、`timeoutMs: 2500`。重新打开页面、以及重启隔离 web 服务进程后再次打开，均读回保存值（另一次保存 `http://127.0.0.1:17863` / `1800`，重启后仍读回这两个值）。
- 隔离 UI 提交失败：两个标签页同时打开配置页，B 先保存 `timeoutMs=2700`；A 的草稿仍为 `2600` 时点击保存，Host 因版本冲突拒绝。A 保留草稿并显示 `role=alert` 文案「Host 拒绝了这些值：可能被更高层配置覆盖、与更新的配置版本冲突，或未通过 Host 校验；草稿已保留。」，隔离 profile 中仍为 B 的 `2700`；点击 **放弃更改** 后恢复读回 `2700`。
- 隔离 UI 恢复默认值：点击两个字段的 **恢复默认值** 并保存后，页面显示 `http://127.0.0.1:17861`、`1000` 和 `已保存。`，隔离 `cordis.patch.yml` 中 HUD 覆盖条目被移除，文件回到该次保存前的内容。
- 真实 DSH Desktop（`desktop` profile，`0.3.0-rc.1`）：经用户确认后，对 `include:liquid-ai-hud-bridge` 调用 `plugin_manager set_plugin(enabled: true)` 触发一次重组，返回 `changed: false`、`application: applied`、`warnings: []`；`cordis_inspect` 的 `plugins.row.config` 中出现 `key: liquid-ai-hud-dsh#liquid-ai-hud-bridge`、`active: true` 的条目。在真实 Desktop 窗口（中文、亮色主题）打开 Plugins → HUD 详情，组件行出现 **配置** 控件；打开后显示标题、`liquid-ai-hud-bridge`、`liquid-ai-hud-dsh`、两个默认值及说明，布局与宿主 Plugins 表单一致。
- 真实 Desktop 非法输入：输入 `http://example.com` 与 `10` 后，窗口无障碍树中出现同样的两条中文错误、字段 `aria-invalid`，**保存** 禁用；真实 `cordis.patch.yml` 的 SHA-256 与验证前一致且无 HUD 条目。
- 真实 Desktop 保存与重载：输入 `http://localhost:17861` 与 `1800` 点击 **保存**，界面显示 `已保存。`；真实 `cordis.patch.yml` 新增 HUD 行 `config: { baseUrl: http://localhost:17861, timeoutMs: 1800 }`，`plugin_manager list_plugins` 中 HUD 条目仍为 `enabled: true` / `fiberPhase: active`。按 F5 重载 Desktop 页面并重新打开 Plugins → HUD → 配置，两个字段读回 `http://localhost:17861`、`1800`，并显示 **恢复默认值**。
- 真实 Desktop 恢复默认值：点击两个 **恢复默认值** 并保存，界面显示默认值与 `已保存。`；真实 `cordis.patch.yml` 移除 HUD 条目，其 SHA-256 回到基线，`package.json`、`pnpm-lock.yaml`、`cordis.yml`、`pnpm-workspace.yaml` 也均与基线一致；HUD 条目仍 `enabled: true` / `active`。
- 真实 Desktop 运行冒烟：恢复默认值后临时启动本仓库 HUD daemon（`HUD_GPU=off`，监听 `127.0.0.1:17861`），约 6 秒后 `/api/snapshot` 读到 `seq: 13`、`state: "thinking"`、`tokensTotal: 94`，确认改为 volatile 引用后的真实 Host 插件仍能接收当前会话事件并上报；随后停止 daemon，`17861` 无监听，真实 profile 未残留 HUD 配置。
- 回归：`npm.cmd run dsh-check` 单元/接线测试 24/24（新增真实流错误顺序用例）、真实临时 daemon 集成 2/2；`npm.cmd run dsh-pack-check` 通过（tarball 10 个文件）；`node --check dsh-plugin/index.js`、`node --check dsh-plugin/client.js`、`git diff --check` 均通过。
- 当时未单独目视配置页的英文界面与暗色主题；当日下午已在隔离 web profile 补充四组合目视，并在真实 Desktop 临时切换英文/深色目视后恢复，见下节。真实 Desktop 做的是页面 F5 重载，不是整个 Desktop 进程重启；完整进程重启后的持久化由隔离 web 服务重启验证。真实 Desktop 运行冒烟在恢复默认端口后完成；单位测试用两个本地 stub HTTP 服务验证了运行中从旧地址切换到新地址与旧 daemon 收到 `idle`。
- 收尾：隔离 web 服务、无头 Chromium、临时 HUD daemon 均已停止；隔离 `DSH_HOME` 与截图/脚本临时目录已删除。真实 Desktop 窗口留在 HUD 配置页（默认值），除 HUD 行外未操作其他插件。

### Plugins 页与配置页多语言 / 主题目视验证（2026-12-20，issue #7）

- 环境：DSH `0.3.0-rc.1`，隔离 `DSH_HOME` 的全新 `web` profile，安装当前 `main` 的 tarball（10 个文件），服务监听 `127.0.0.1:17980`；Chrome 159 无头模式使用独立临时用户目录和 CDP 驱动页面。只在隔离 profile 的设置页切换语言和外观，未改动真实 Desktop 的语言或主题。
- 四种组合均目视并读取页面状态：中文 + 浅色、中文 + 深色、英文 + 深色、英文 + 浅色。实际 `color-scheme` 分别为 light/dark，页面背景为 `rgb(255,255,255)`（浅色）和 `rgb(21,21,23)`（深色）。
- Plugins 列表：中文显示「Liquid AI HUD 状态桥接」，英文显示 `Liquid AI HUD bridge`；两种语言下的描述分别为 locale 中的中文/英文文案，开关为开启。浅色与深色下插件图标都可见。
- Plugins 详情：标题、描述、版本 `v0.1.0`、包名 `liquid-ai-hud-dsh`、README 回落标题 `Liquid AI HUD — DSH bridge` 均正确；组件行显示 `运行中` / `Running`、开关开启，并有 `配置` / `Configure` 控件；图标 `naturalWidth=128`、`naturalHeight=128` 且加载完成。页面文本中没有看到 HUD 条目的元数据或运行诊断。英文界面下 README 仍回落到包内唯一的中文 README，这是当前没有本地化 detail 文档的预期回落，不是标题/描述未翻译。
- HUD 配置页：四种组合下都显示本地化的两个字段、默认值与约束提示；英文为 `HUD daemon address`、`Report timeout (ms)`、`Default: http://127.0.0.1:17861`、`Default: 1000`，中文对应文案一致。初始值 `http://127.0.0.1:17861` / `1000`，未修改时 `保存` / `Save` 禁用；深色下输入、提示和禁用按钮都清晰可读。本次只做目视，没有在英文/暗色下重复保存链路；保存、归一化、冲突与恢复默认已在中文亮色隔离 UI 和真实 Desktop 验证。
- 真实 Desktop 补充（经用户批准临时切换并恢复）：在真实 `desktop` profile 的设置页把「中文 + 跟随系统」临时切为 `English + Dark`。Plugins 列表中 HUD 行显示 `Liquid AI HUD bridge`、英文描述、深色下可见的图标和开启的开关，HUD 行没有元数据或运行诊断（列表里其他插件的红色不兼容提示与本插件无关）。
- 真实 Desktop HUD 详情：显示 `Liquid AI HUD bridge`、`v0.1.0`、`liquid-ai-hud-dsh`、英文描述和深色下可见的图标；README 回落到包内唯一的中文 README（预期）。组件区显示 `Components 1 total · 1 running`，组件行标题/描述/IDs 正确、状态 `Running`、开关开启；无障碍树中有 `Configure Liquid AI HUD bridge`，调用后成功进入配置页。
- 真实 Desktop 配置页（英文、深色）：显示 `HUD daemon address` = `http://127.0.0.1:17861`、`Report timeout (ms)` = `1000` 及两条英文默认值/约束提示，初始 `Save` 禁用且清晰可读。未在英文/暗色下输入或保存，避免额外改动真实 profile；输入校验、保存、冲突与恢复默认仍由中文亮色真实 Desktop 与隔离 UI 覆盖。
- 恢复与收尾：检查后把真实 Desktop 设置恢复为 `中文` + `跟随系统`（`跟随系统` 为选中状态，界面解析回浅色），关闭设置并回到原会话视图；未修改 HUD 配置（真实 profile 的 `cordis.patch.yml` 无 HUD 覆盖）或插件开关。原“真实 Desktop 英文/暗色未目视”的缺口至此关闭。

## 已知限制 / 尚未验证

- `dsh-plugin/vendor/hud-client.mjs` 是 `sdk/index.mjs` 的随包副本；修改 SDK 后需要同步复制该文件，`dsh-plugin/test/vendor-sync.test.mjs` 会校验两者一致。
- tarball 安装验证使用隔离 `DSH_HOME` 的全新 CLI profile，不是既有 `desktop` profile；Plugins 页渲染记录见 issue #7 与下方验证小节。#8 已补多 agent 聚合、卸载/重新启用、真实流错误顺序、`disposed` 清理与 HMR linked-package 热重载验证；`agent/disposed` 繁忙分支在 `0.3.0-rc.1` 内置 `agent-loop` 下总在 `idle` 之后触发，只能由合成测试防御。
- `engines.dsh` 现为 `^0.3.0-rc.1 || 0.4.0-rc.1 || ^0.4.0-rc.2`；DSH 升级后 API 变化需重新检查。
- **2027-01-02 rc.2 兼容补验**：运行中的 DSH `0.4.0-rc.2` 原先因 `engines.dsh` 不满足报 `incompatible-version`，插件行未挂载、桥接未加载。官方升级索引 rc.1→rc.2 无涉及本插件接口的迁移项；在 rc.2 安装源码中核对到所用 `agent/status`、`agent/assistant-stream`、`agent/error`、`agent/disposed`、`loader/volatile-update`、`configForms`/`whileServed`、`plugins.row.config` 与 `text-delta`/`tool-call-delta` 仍在。放宽声明并重新应用后，`list_plugins` 显示 `include:liquid-ai-hud-bridge` 为 `enabled: true`、`fiberPhase: active`；daemon 收到真实 `streaming`/`thinking` 上报，只读快照 `tokensTotal` 由 583 增至 1059，HUD 保持单条 SSE。未使用版本豁免、未改 DSH 安装包。配置页在 rc.2 的实际渲染与保存、DSH 进程重启后的重载仍未复验；未来 `0.4.x`/`0.5` 升级仍需重新核对。
- Plugins 页已在真实 `desktop` profile 目视中文/亮色与英文/深色：列表与详情页显示对应语言的标题、描述和图标；列表开关为开启、详情组件为运行中，与 profile 的 `enabled`/`active` 一致；详情页显示 README 回落，无 HUD 条目的元数据诊断。隔离 web profile 覆盖了中文/英文 × 浅色/深色四种组合。
- HUD 配置页已在真实 `desktop` profile 目视中文/亮色下的默认值、说明、非法输入反馈、保存、重载读回与恢复默认值，以及英文/深色下的本地化标签、默认值、提示和禁用保存按钮；隔离 web profile 覆盖四种语言/主题组合的文案与布局。英文/暗色下未重做保存链路。真实 Desktop 页面重载与隔离 web 服务重启均已验证，整个 Desktop 进程重启未单独执行。
- 端口隔离：真实 `desktop` profile 的 HUD 插件开启时会持续向默认 17861 上报当前会话事件。用隔离 profile 做 SSE 取证时应配置独立端口（本次分别使用 17862 和 17863），否则 daemon 会把真实会话与隔离 agent 的状态混在一起。
- 配置页依赖 DSH `0.3.0-rc.1` 的 `plugins.row.config`、`configForms` 表单快照/`mutate` 契约与 `loader/volatile-update`；升级 DSH 后需要重新验证这些接口和已安装页面的实际渲染。
- token 是显示用估计值（见上），不是 `usage` 或计费口径。

### 配置 schema 校验边界与风险（2026-12-20）

当前配置在默认值下工作正常；以下是已知的 schema / 运行时差异，遇到时需要按实际行为判断：

- `timeoutMs` 的 schema 仍会接受 `NaN`：Schemastery 只用上下界比较数字，`NaN` 会通过校验；配置页输入 `NaN` 会被客户端校验拒绝并提示，`apply` 在运行时用 `Number.isFinite` 拒绝它，打印警告并回退到 `1000`。`config.test.mjs` 已覆盖这一 schema/运行时差异。
- `baseUrl` 的 schema 允许路径、查询、片段和 `:0` 端口，但 `apply` 只保留 `origin`：
  - `http://127.0.0.1:17861/hud` 会通过校验，实际上报仍发到 `http://127.0.0.1:17861/api/report`，`/hud` 被静默丢弃；这是当前预期行为，已有测试覆盖。
  - `:0` 是保留端口；直接写入原始配置时所有上报仍会静默失败。配置页现在会拦截 `:0`、路径、查询、片段和凭据并显示明确提示，因此通过 UI 不会保存这些值。
- 默认值与校验现在有三处独立实现：Host `Config` schema、`apply` 的回退与归一化、浏览器端 `client.js` 的表单校验/默认值。三者当前保持相同的默认值，但 UI 有意更严格（例如拒绝路径和 `:0`）。修改默认值、范围或允许的 URL 形状时需要同步更新三处与相关测试；运行时 Schemastery 由 DSH 提供，Host 测试依赖解析到 `3.20.1`。
- 配置页的保存走 `configForms`/配置编辑器；绕过 UI 直接写入原始配置时仍按 schema 与 `apply` 行为处理。`--dump-config-schema` 只验证 schema 投影，不能替代已安装页面上的真实渲染与保存验证。
- issue #9 只覆盖 Config schema 与运行时校验；配置页 UI 的实现与真机验收记录见 #14 和上方验证小节。

这些差异不会让插件崩溃，也不会向远端发送遥测；影响主要出现在绕过 schema、或提交上述边界值时出现“校验通过但实际不采用/不生效”。
