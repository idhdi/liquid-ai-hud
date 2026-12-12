# 🚧 PREVIEW · Liquid AI Cockpit（服务端预览版）

> [!WARNING]
> **待确认，请勿合并到 main。** 本分支用于测试启动校验、异常退出、SSE 清理及健康检查。
> 请求体校验模块仅有独立测试，尚未接入上报路由。SSE 暂无业务数据源。

> 基于 [LiquidGlass-UI](https://github.com/idhdi/LiquidGlass-UI) 物理光学引擎打造的 AI 交互与监控驾驶舱插件，以 **Antigravity Auxiliary Pane** 侧栏形式运行。

## 🌟 核心特性

- 💧 **水滴粘滞思考态 (Gooey Thinking Pulse)**：SVG 高斯模糊 + 颜色矩阵阈值化，模拟液体表面张力的拉丝断裂与融合回弹。
- 🌈 **动态菲涅尔边缘光 (Fresnel Rim Light)**：根据鼠标位置实时计算光束焦点，倒角边缘聚光反射。
- 🧊 **3D 玻璃物理厚度视差 (3D Depth & Parallax)**：透视倾斜配合三层空间深度位移，呈现 5mm 水晶玻璃厚重感。
- 🌊 **水下波光焦散层 (Caustics Drift Layer)**：多层渐变漂移，流光溢彩。
- 🔍 **代码微观折射透镜 (Optical Lens Inspector)**：置换贴图驱动的局部放大与 RGB 棱镜色散。
- 💧 **水珠重力流淌 (Trickle & Wet Trail)**：凝结水珠受重力滑落，留下渐隐湿痕。
- 🧩 **Aux Pane 窄宽度适配 / 减少动画偏好**：560px 以下自动切换为紧凑布局，`prefers-reduced-motion` 下停用持续动画。

> 说明：当前界面中的 AI 状态、吞吐、Subagent 等数据为**前端模拟演示**，尚未接入真实模型 / Agent 流。插件骨架、侧栏能力与光学材质已就绪，可按需接入 Antigravity SDK 或自有后端。

## 📁 目录结构

```text
liquid-ai-hud/
├── plugin.json                 # Antigravity 插件清单（$schema / logo / 元信息）
├── assets/
│   └── logo.svg                # 插件图标
├── sidecars/
│   └── liquid_hud/
│       ├── sidecar.json        # 注册 Aux Pane 侧栏视图
│       ├── server.mjs          # 本地静态服务（Node.js，127.0.0.1）
│       └── web/
│           └── index.html      # 驾驶舱主界面（单文件、零外部依赖）
├── README.md
└── LICENSE
```

## 🚀 安装

插件遵循 Antigravity 官方插件结构：`plugin.json` + `sidecars/<id>/`（参考 [Plugins](https://antigravity.google/docs/plugins/) 与 [Sidecars](https://antigravity.google/docs/sidecars/) 文档）。

### 方式一：本地目录安装（推荐）

1. 将本仓库放到插件目录：

   ```text
   全局：~/.gemini/config/plugins/liquid-ai-hud/
   或工作区：<project>/.agents/plugins/liquid-ai-hud/
   ```

2. 在 Antigravity 中打开 `/plugin`，在 Installed 里启用 **Liquid AI Cockpit**；或直接编辑 `~/.gemini/config/config.json` 启用 `sidecars["liquid-ai-hud/liquid_hud"]`。
3. 在 Auxiliary Pane 的 `+` 菜单选择 **Liquid AI HUD**。

### 方式二：开发预览（不装插件）

```bash
cd sidecars/liquid_hud
node server.mjs
# 打开 http://127.0.0.1:4173
```

手动指定端口可设置 `HUD_PORT`，只接受 1 到 65535 的十进制整数，空值也会报错。未设置时读取 Antigravity 注入的 `PORT`（允许 0 自动分配端口），两者均未设置时使用 4173。

正常关闭返回 0，运行期未捕获异常返回 1，配置或监听启动失败返回 2。自启脚本可仅在返回 1 时重试。当前 sidecar 的 `restart_policy` 仍为 `always`。

遇到 `uncaughtException` 或 `unhandledRejection` 时，服务将事件名和异常详情同步写入标准错误，随即以退出码 1 结束，避免后台状态异常时界面仍显示正常。

```powershell
$env:HUD_PORT=4200; node server.mjs
```

```bash
HUD_PORT=4200 node server.mjs
```

## 🔒 服务端行为

`server.mjs` 只监听 `127.0.0.1`，并做了以下约束：

- 使用 `new URL(req.url)` 取 pathname，查询串不会再导致 404；
- `path.resolve` + 前缀校验，`/../server.mjs` 等路径穿越请求返回 `403`；
- 仅允许 `GET/HEAD`，其余返回 `405`；
- 完整 MIME 映射（html/js/css/svg/png/woff2…）、`Content-Length`、`no-store`、`nosniff`；
- 支持 `PORT` 环境变量与优雅退出，便于 Antigravity 重启 sidecar。

## 🧪 本地验证

```bash
node --check sidecars/liquid_hud/server.mjs
PORT=4201 node sidecars/liquid_hud/server.mjs &
curl -I http://127.0.0.1:4201/                 # 200
curl -I "http://127.0.0.1:4201/?cache=1"       # 200（查询串不再 404）
curl -I --path-as-is http://127.0.0.1:4201/../server.mjs   # 403
```

## 📄 License

MIT

### SSE 与健康检查

- `GET /events` 建立事件流，先发送 `ready`，每 15 秒发送一次心跳注释。业务事件可通过 `streams.publish(value)` 广播，当前未接入上报数据源。
- `GET /health` 返回 `{"ok":true,"sseClients":0}`，其中 `sseClients` 为当前连接数。
- 连接关闭、写入异常或每个连接待写数据超过 64 KiB 时移除该连接。部署时保留仓库根目录的 `server/sse.mjs`。
- 在仓库根目录运行 `node --test server/sse.test.mjs` 验证清理和计数。
