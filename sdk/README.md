# Node SDK

安装此仓库的 Git 版本或本地检出后，可在 Node.js 18+ 的 ESM 应用中使用。SDK 零依赖，默认连接 http://127.0.0.1:17861。

```js
import { createHudClient } from 'liquid-ai-hud';
const hud = createHudClient(); await hud.state('thinking');
```

进入流式阶段时显式调用 `await hud.state('streaming')`，然后用 `hud.tokens(5)` 增加本轮 token 数。可用 `hud.queue(2)` 上报排队数。

| 方法 | 行为 |
| --- | --- |
| `state(value)` | `thinking` 或 `streaming` 开启或更新运行，`idle` 或 `done` 结束运行 |
| `tokens(count = 1)` | 对活跃运行增加计数，每约 100 毫秒合并一次。计数不改变状态，未开启运行时忽略 |
| `queue(size)` | 设置 0 到 64 的队列长度，下次快照会携带该值 |
| `done()` | 尝试发送带最终累计值的 `done` 快照并停止续租，之后仍可开启新运行 |
| `close()` | 释放活跃运行并发送最终累计值，关闭后忽略新上报，可重复调用 |

`createHudClient({ baseUrl, timeoutMs, producerId })` 可覆盖地址、单次请求超时和生产者 ID。默认超时为 1000 毫秒，默认每个客户端实例生成独立的 producer ID。活跃运行每 3 秒续租。

发送端只保留一条在途请求和一份待发的最新快照。后续更新覆盖待发快照。结束快照可取消在途的普通上报，超时和网络失败静默丢弃。Promise 表示发送尝试结束或该更新被替换，快速变化的中间状态可能被合并。如果下一轮开始前需要让上一轮完成发送尝试，请先等待 `done()`。

所有上报只走 `POST /api/report`。新 SDK 默认发送租约快照，`createHudRunClient()` 是同一入口。升级时先更新 daemon。旧客户端仍可发送增量 `tokens`，进入 streaming 须显式报告状态。

在仓库根目录运行 `npm run sdk-check` 和 `npm run lease-check` 复验。

### 测试注入

`createHudClient({ fetch, scheduler })` 可注入与内置 fetch 兼容的函数和调度器。调度器提供 `now()`、`setTimeout()`、`clearTimeout()`、`setInterval()` 和 `clearInterval()`。`now()` 返回毫秒时间戳。未传入时使用 Node 内置 fetch 与系统定时器。

### 诊断

默认不输出日志。调用 `hud.getDiagnostics()` 可读取本客户端的计数和最后一次错误。计数区分 HTTP 成功、拒绝、超时、取消、丢弃的快照、合并的更新和忽略的输入。HTTP 成功表示收到 2xx，daemon 忽略的重复或乱序快照可在服务端健康数据中查看。

`createHudClient({ debug: true })` 启用控制台告警。也可传入 `logger(entry)` 或带 `warn(entry)` 的 logger。每个诊断组件最多每 10 秒输出一次失败摘要，所有失败仍计数。错误只记录类别、时间和可用的 HTTP 状态，不记录 URL、请求体或响应体。日志回调失败不会中断应用。

## 独立打包

在仓库根目录运行 `npm pack ./sdk`，生成独立 SDK tarball。在消费项目中用 `npm install <tarball 路径>` 安装，然后从 `@idhdi/liquid-ai-hud-sdk` 导入客户端。协议常量和校验可从 `@idhdi/liquid-ai-hud-sdk/protocol` 导入。包内只包含 SDK 和协议，与 daemon、DSH 运行环境无依赖关系。目前使用本地打包流程，包仍标记为 private。
