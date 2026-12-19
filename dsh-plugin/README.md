# Liquid AI HUD — DSH bridge

这是一个 **Host-only 的 DSH 插件 bundle**，只观察 DeepSeek Harness 的 agent 事件，并沿用 `POST /api/report` 上报给本机 Liquid AI HUD daemon。它不写会话日志、不改 agent 决策、不做 UI。已在 DSH Desktop `0.3.0-rc.1` 的 `desktop` profile 中安装并验证，见下方「真机验证」。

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
- 租约：bridge 将 DSH 事件映射为状态变化，由 SDK 每 3 秒续租当前运行，daemon 按 12 秒租约处理意外退出。不同 DSH 插件实例拥有独立的 producer ID，同一实例内的 agent 仍按上面的规则聚合。
- 升级时先启动支持租约的 daemon，再重载插件。旧 daemon 不认识完整快照的累计 token 字段。
- token 是**估计值**，只用于 HUD 波纹/TPS，不是计费口径：CJK 等宽字符按 1 token/字，其余每 4 个字符计 1 token，小数余量跨 chunk 累计。`usage` chunk 暂未使用。
- 卸载插件时如果 HUD 仍在 `thinking`/`streaming`，会立刻上报 `idle`，避免残留状态一直等到 daemon 超时。
- 上报完全异步且静默失败；回调全部包在 `try/catch` 里。daemon 没开不影响 DSH。

## 配置

`cordis.patch.yml` 中：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `baseUrl` | `http://127.0.0.1:17861` | 只接受 http(s) 回环地址；带用户名/密码会被拒绝。非法值会打一条警告并回退默认地址 |
| `timeoutMs` | `1000` | 单次上报超时，范围 50–30000ms |

插件本身没有声明 `Config` schema，只在 `apply` 里校验这两个字段。

## 沙盒验证（第 1 层）

在仓库根目录：

```powershell
npm.cmd run dsh-check
```

或分开跑：

```powershell
node --test dsh-plugin/test
node dsh-plugin/tools/live-check.mjs
```

- `dsh-plugin/test/bridge.test.mjs`：用合成帧和假 HUD 客户端检查状态映射、token 估计、多 agent 聚合、异常与卸载清理。
- `dsh-plugin/test/fixtures/agent-events.json`：保存已支持的 DSH 事件形状和几种不兼容变形。升级 DSH 后用新契约复核 fixture。运行时会忽略无法解码的事件并计数。

`createBridge({ hud, scheduler })` 可注入与 SDK 共用的调度器契约。单测用手动推进的时钟验证 300 毫秒 settle 和卸载清理。真实 HTTP、SSE 和生产者异常退出由 `dsh-plugin/tools/live-check.mjs` 验证。

插件默认安静。调试时可在 patch 的插件配置中设 `debug: true`。程序化调用 `apply()` 时也可注入 `logger(entry)` 或带 `warn(entry)` 的 logger。插件、bridge 和 SDK 每个组件最多每 10 秒输出一次失败摘要，事件和上报正文不会写入诊断。
- `dsh-plugin/test/apply.test.mjs`：用假 Cordis context + 本地 stub HTTP 服务，验证事件注册、SDK 上报顺序和 cleanup。
- `dsh-plugin/tools/live-check.mjs`：自启临时真实 daemon（随机回环端口），用假 context 注入合成事件，从真实 SSE `/events` 验证 `thinking → streaming → done`、`tokensTotal` 和卸载清理。

这三层都不安装到 DSH profile，也不会读写真实会话。

## 真机验证（第 2 层，2026-12-19）

- 环境：DSH Desktop `0.3.0-rc.1`（`desktop` profile），HUD daemon 监听 `127.0.0.1:17861`（`HUD_GPU=off`）。插件用 `plugin_manager install_bundle` 以本地目录 link 安装，返回 `application: applied`、`warnings: []`；profile 行 `include:liquid-ai-hud-bridge` 存在。
- 真实事件：本会话和真实 subagent 的 `agent/assistant-stream` 都驱动了 daemon。subagent 纯文本输出期间，SSE 记录到 `thinking → streaming`，`tokensTotal` 从 599 增至 1255（+656）；本会话的工具调用同样触发 `streaming` 和 token 计数。
- 完整收尾（本地时间 2026-12-19）：一轮结束后 SSE 在 13:43:08.275 收到 `done`，13:43:10.853 回到 `idle`，间隔约 2.58s，符合 daemon 的 2.5s `done → idle` 超时。
- 历史现象：旧增量协议曾在长工具等待中触发 10 秒 `thinking` 超时。现在租约覆盖 `thinking` 和 `streaming`，运行结束或插件卸载时停止续租。
- 回归：`npm.cmd run dsh-check` 单元/接线测试 10/10、真实临时 daemon 集成 2/2。
- 资源检查：manifest 导出、`locale/en.json`、`locale/zh.json`、`icon.svg`（1956 字节有效 SVG）均通过；从 profile 目录 `import('liquid-ai-hud-dsh')` 能解析到 `index.js` 的 `apply`。

## 已知限制 / 尚未验证

- 目前 `index.js` 从 `../sdk/index.mjs` 引入客户端，供本地目录链接安装使用。发布/打包成独立 npm 包前，需要把 SDK 作为依赖打包或随包附带。
- `engines.dsh` 声明为 `^0.3.0-rc.1`；DSH 升级后 API 变化需重新检查。
- Plugins 页里的标题、描述和图标渲染没有浏览器控制，尚未目视验证。
- token 是显示用估计值（见上），不是 `usage` 或计费口径。
