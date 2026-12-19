# Node SDK

安装此仓库的 Git 版本或本地检出后，即可在 Node.js 18+ 的 ESM 应用中使用。SDK 零依赖，默认连接 `http://127.0.0.1:17861`。

```js
import { createHudClient } from 'liquid-ai-hud';
const hud = createHudClient(); await hud.state('thinking');
```

后续可调用 `hud.tokens(5)` 上报增量，或用 `hud.queue(2)` 上报排队数。调用 `await hud.done()` 会先发送待上报的 token，再上报 `done`。应用退出前可调用 `await hud.close()`，它会提交余量并等待已排队的请求结束。

| 方法 | 行为 |
| --- | --- |
| `state(value)` | 接受 `idle`、`thinking`、`streaming`、`done`，在前序 token 报告之后发送 |
| `tokens(count = 1)` | 每约 100 毫秒合并正整数增量，每次调用最多 1,000,000 个。请求未完成时继续累积，避免为 token 窗口堆积请求 |
| `done()` | 先发送待上报 token，再发送 `done`。客户端仍可继续使用 |
| `queue(size)` | 上报 0 到 64 的队列长度 |
| `close()` | 发送剩余 token 并等待已排队请求。可重复调用，关闭后的上报会被忽略 |

`createHudClient({ baseUrl, timeoutMs })` 可覆盖地址和单次请求超时，默认超时为 1000 毫秒。所有上报只使用 `POST /api/report`。daemon 未启动、请求超时或返回失败时，上报会静默丢弃。方法返回的 Promise 表示尝试结束，适用于遥测。调用 `tokens()` 后若应用即将退出，请等待 `done()` 或 `close()`。

在仓库根目录运行 `npm run sdk-check`，执行单元测试和独立 daemon 的 SSE 集成检查。
