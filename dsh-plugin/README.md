# Liquid AI HUD — DSH bridge

这是一个 **Host-only 的 DSH 插件 bundle**，只观察 DeepSeek Harness 的 agent 事件，并沿用 `POST /api/report` 上报给本机 Liquid AI HUD daemon。它不写会话日志、不改 agent 决策、不做 UI。已在 DSH Desktop `0.3.0-rc.1` 的 `desktop` profile 中以本地目录安装并验证，见下方「真机验证」；SDK 客户端随包附带，可以独立打包安装。

## 安装

### 本地目录（开发 / 当前真机验证方式）

在 DSH Desktop 的 **Plugins** 页添加 `dsh-plugin/` 的绝对路径，或通过 `plugin_manager` 的 `install_bundle` 传入该目录。目录安装会链接检出目录。

### 独立 tarball

在仓库根目录：

```powershell
npm.cmd pack ./dsh-plugin
```

会生成 `liquid-ai-hud-dsh-<版本>.tgz`。把 `.tgz` 的绝对路径交给 DSH 的插件安装入口（**Plugins** 页或 `plugin_manager` 的 `install_bundle`）即可安装到 profile。`dsh-plugin/package.json` 的 `files` 已包含随包 SDK 客户端 `vendor/hud-client.mjs`；运行时不再读取仓库里的 `sdk/` 或任何 `../` 路径，也没有运行时 npm 依赖或安装脚本。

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
| `agent/error` | 流式降为 `thinking`（延迟到 settle）；后续 `idle`/`disposed` 负责收尾 |
| `agent/disposed` | 从活跃集合移除；若该 agent 仍 busy 则按完成收尾 |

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
- 本包是 Host-only，没有浏览器端一半；DSH `0.3.0-rc.1` 不会仅凭 Host `Config` 自动生成 Plugins 配置页。当前 `baseUrl` 与 `timeoutMs` 只能在 `cordis.patch.yml` 或 profile patch 中设置，使字段在 Plugins 页可看可改需要额外的客户端 slot 注册（`plugins.bundle.config` 或 `plugins.row.config`）；配置页 UI 由 #14 跟踪。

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
- `dsh-plugin/test/apply.test.mjs`：用假 Cordis context + 本地 stub HTTP 服务，验证事件注册、SDK 上报顺序和 cleanup。
- `dsh-plugin/test/config.test.mjs`：验证 `Config` 的默认值、回环 URL 与超时范围校验，以及 `apply` 对直接传入非法值的运行时回退。
- `dsh-plugin/test/vendor-sync.test.mjs`：校验随包副本 `vendor/hud-client.mjs` 与 `sdk/index.mjs` 一致，防止两边漂移。
- `dsh-plugin/tools/live-check.mjs`：自启临时真实 daemon（随机回环端口），用假 context 注入合成事件，从真实 SSE `/events` 验证 `thinking → streaming → done`、`tokensTotal` 和卸载清理。

这三层都不安装到 DSH profile，也不会读写真实会话。

## 打包验证（第 1 层）

在仓库根目录：

```powershell
npm.cmd run dsh-pack-check
```

- `npm pack` 在临时目录生成插件 tarball，并确认 tarball 包含 `index.js`、`bridge.js`、`vendor/hud-client.mjs`、`cordis.patch.yml`、两个 locale、`icon.svg`、`README.md` 和 `package.json`。
- 把 tarball 安装到一个全新的临时目录，用裸包名 `import('liquid-ai-hud-dsh')` 导入，检查 `Config({})` 的默认值，并在只提供 `on` / `effect` 的最小 Cordis 替身上调用 `apply`，确认注册了 4 个事件并返回 cleanup。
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
- 该验证只覆盖 schema 投影，不代表 Plugins 页有配置表单。DSH `0.3.0-rc.1` 的配置页由客户端 slot（`plugins.bundle.config` / `plugins.row.config`）提供；本包是 Host-only，没有这些注册。2026-12-20 在真实 `desktop` profile 的插件详情页也没有出现配置入口；配置页 UI 由 #14 跟踪。
- 本次验证只使用隔离 `DSH_HOME`，没有对真实 `desktop` profile 执行安装或修改操作。

## 真机验证（第 2 层，2026-12-19）

- 环境：DSH Desktop `0.3.0-rc.1`（`desktop` profile），HUD daemon 监听 `127.0.0.1:17861`（`HUD_GPU=off`）。插件用 `plugin_manager install_bundle` 以本地目录 link 安装，返回 `application: applied`、`warnings: []`；profile 行 `include:liquid-ai-hud-bridge` 存在。
- 真实事件：本会话和真实 subagent 的 `agent/assistant-stream` 都驱动了 daemon。subagent 纯文本输出期间，SSE 记录到 `thinking → streaming`，`tokensTotal` 从 599 增至 1255（+656）；本会话的工具调用同样触发 `streaming` 和 token 计数。
- 完整收尾（本地时间 2026-12-19）：一轮结束后 SSE 在 13:43:08.275 收到 `done`，13:43:10.853 回到 `idle`，间隔约 2.58s，符合 daemon 的 2.5s `done → idle` 超时。
- 心跳：真机长工具等待时曾观察到 daemon 的 10s `thinking` 超时把状态打回 `idle`；加入 5s 心跳并重新加载插件后，连续 13s 无事件仍保持 `thinking`（`since=13167ms`）且未再出现该超时。
- 回归（2026-12-20）：`npm.cmd run dsh-check` 单元/接线测试 15/15、真实临时 daemon 集成 2/2。
- 资源检查：manifest 导出、`locale/en.json`、`locale/zh.json`、`icon.svg`（1956 字节有效 SVG）均通过；从 profile 目录 `import('liquid-ai-hud-dsh')` 能解析到 `index.js` 的 `apply`。
- 打包检查（2026-12-20）：`npm.cmd run dsh-pack-check` 通过；tarball 在全新临时目录安装后可裸包名导入并调用 `apply`，不依赖 `../sdk`。
- 全新 profile 安装（2026-12-20）：tarball 已安装到隔离的 `DSH_HOME` / `hud-verify` profile 并验证导入、`apply` 与 `--dump-config`；真实 `desktop` profile 未被改动。

### 多 agent 聚合与卸载验证（2026-12-20，issue #8）

- 环境：真实 DSH Desktop `0.3.0-rc.1` 的 `desktop` profile，已有本地目录 link 安装的 `include:liquid-ai-hud-bridge`（`moduleName: liquid-ai-hud-dsh`），处于 `enabled: true` / `fiberPhase: active`。验证时启动临时 HUD daemon（`HUD_GPU=off`，监听 `127.0.0.1:17861`），用只读客户端抓取 `/events`。验证后 daemon 和抓取任务均已关闭，`17861` 无监听，临时抓取脚本和日志已删除；HUD 条目仍为 `enabled: true` / `active`，未修改 `cordis.patch.yml` 或其他插件。
- 多 agent 聚合：主 agent 运行期间启动两个真实 subagent：`hud-stream` 输出约 120 词的文本，`hud-sleep` 先等待 6 秒再回复。SSE 在 `2026-12-20T08:21:35Z`–`08:22:11Z` 记录到多次 `thinking ↔ streaming` 切换；`tokensTotal` 从抓取开始时的 491 增至 1362（子 agent 输出阶段约 639→1247）。两个 subagent 结束后主 agent 仍在运行，daemon 保持 `thinking`，期间没有出现 `done`，说明子 agent 收尾没有提前结束整轮。
- 唯一一次 `done` 与回落：上一轮结束时，daemon 日志在 `2026-12-20T08:26:32.288Z` 记录一次 `state=done (report)`；SSE 的 `done` 段为 seq 514–517 的 3 个连续快照（约 2.5s 脉冲），随后在 `08:26:34.977Z` 记录 `state=idle (done→idle)`，间隔约 2.69s。直到下一轮开始前的 67 个快照均为 `idle`，`tokensTotal` 保持 2483。即两个 subagent 先结束、主 agent 最后结束时只观察到一个连续的 `done` 脉冲。
- 卸载清理：通过 `plugin_manager set_plugin` 临时关闭 `include:liquid-ai-hud-bridge`，返回 `changed: true`、`application: applied`、`warnings: []`。约 1 秒内 SSE 从 `thinking` 降到 `idle`（`08:23:10.543Z`，seq 221）；随后约 62 秒内的 60 个快照全部为 `idle`，`tokensTotal` 保持 1362，主 agent 仍在活动但 HUD 不再收到其事件。
- 重新启用：再次通过 `plugin_manager set_plugin` 启用同一插件，返回 `changed: true`、`application: applied`。条目恢复为 `enabled: true` / `fiberPhase: active`；约 2.4 秒内 SSE 恢复 `thinking → streaming`，`tokensTotal` 从 1362 增至 1453，确认监听器重新注册并恢复上报。
- 尚未验证：`agent/error` 发生时从 `streaming` 降到 `thinking` 的真实流中断尚未复现；`agent/disposed` 的单独分支、修改源码触发的真正热重载也未单独验证。这些路径目前仍只有 `bridge.test.mjs` 的合成测试覆盖，issue #8 保持 open。

## 已知限制 / 尚未验证

- `dsh-plugin/vendor/hud-client.mjs` 是 `sdk/index.mjs` 的随包副本；修改 SDK 后需要同步复制该文件，`dsh-plugin/test/vendor-sync.test.mjs` 会校验两者一致。
- tarball 安装验证使用隔离 `DSH_HOME` 的全新 CLI profile，不是既有 `desktop` profile；Plugins 页渲染由 issue #7 跟踪；#8 已补多 agent 聚合、卸载清理与重新启用验证，`agent/error`、`agent/disposed` 单分支与源码热重载仍未覆盖。
- `engines.dsh` 声明为 `^0.3.0-rc.1`；DSH 升级后 API 变化需重新检查。
- Plugins 页（2026-12-20，真实 `desktop` profile，亮色主题、中文界面）已目视：列表与详情页显示标题、描述和图标；列表开关为开启、详情组件为运行中，与 profile 的 `enabled`/`active` 一致；详情页显示 README 回落，无元数据诊断。英文界面和暗色主题尚未目视验证。
- DSH `0.3.0-rc.1` 不会仅凭 Host `Config` 自动生成配置页；本包没有客户端配置页，当前无法在 Plugins 页查看或编辑 `baseUrl`/`timeoutMs`，也没有 UI 非法值反馈。`--dump-config-schema` 只能证明 schema 可投影；配置页 UI 由 #14 跟踪。
- token 是显示用估计值（见上），不是 `usage` 或计费口径。

### 配置 schema 校验边界与风险（2026-12-20）

当前配置在默认值下工作正常；以下是已知的 schema / 运行时差异，遇到时需要按实际行为判断：

- `timeoutMs` 的 schema 会接受 `NaN`：Schemastery 只用上下界比较数字，`NaN` 会通过校验；`apply` 在运行时用 `Number.isFinite` 拒绝它，打印警告并回退到 `1000`。当前单测没有覆盖 `NaN`。
- `baseUrl` 的 schema 允许路径、查询、片段和 `:0` 端口，但 `apply` 只保留 `origin`：
  - `http://127.0.0.1:17861/hud` 会通过校验，实际上报仍发到 `http://127.0.0.1:17861/api/report`，`/hud` 被静默丢弃；这是当前预期行为，已有测试覆盖。
  - `:0` 是保留端口；配置后所有上报都会静默失败，但配置页不会提示。
- schema 的默认值与 `apply` 的回退默认值是两处独立硬编码；运行时 Schemastery 由 DSH 提供，测试依赖解析到 `3.20.1`。修改默认值或升级 DSH 时，需要同时核对两处默认值和测试版本。
- 当前没有配置页 UI：DSH 仅凭 Host `Config` 不会自动生成 Plugins 配置页，本包也没有注册客户端配置 slot。因此 `baseUrl`/`timeoutMs` 只能在 `cordis.patch.yml` 或 profile patch 中修改，`--dump-config-schema` 只验证 schema 投影。
- 配置页 UI 已拆到 #14；issue #9 已调整为只覆盖 Config schema 与运行时校验。

这些差异不会让插件崩溃，也不会向远端发送遥测；影响主要出现在绕过 schema、或提交上述边界值时出现“校验通过但实际不采用/不生效”。
