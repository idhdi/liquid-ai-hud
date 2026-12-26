# Liquid AI HUD · Antigravity 侧栏动效开关

> 以 **Antigravity Auxiliary Pane** 侧栏形式运行的液态动效控制入口；独立可见的 Q 版只读 HUD 由同一个本地 sidecar 提供。

## 当前能力

- **Aux Pane 只做动效开关**：根页面只显示液态动效的运行/暂停开关和说明，不展示 HUD 指标，不向 daemon 读写数据。
- **Q 版 HUD 独立可见**：`http://127.0.0.1:4173/q/` 是正式只读页面，订阅既有 daemon 的 `/events`，呈现真实状态、累计估算 tokens、吞吐、queue、温度和热层。
- **同源偏好同步**：开关和 Q 页由同一个 sidecar 地址提供，`web/motion-preference.js` 用 `localStorage`（`liquidHud.motion.v1`）与 `BroadcastChannel`（`liquidHud.motion`）同步暂停偏好，刷新保留、清除本地数据后恢复默认运行；不经过 daemon。
- **暂停只停视觉**：液态动效暂停时，SSE、读数刷新、状态颜色、离线清零和自动重连继续；断线后旧读数显示 `—`，恢复后自动重连。
- **调试能力留在 lab**：可写的模拟按钮、状态快捷键和自动演示只在 `lab/`；正式 Q 页没有这些控件或写入路径。
- **可访问性**：开关是原生按钮并提供 `role="switch"`；Q 页和侧栏支持窄宽度与 `prefers-reduced-motion`。

> 说明：要看到真实读数，需要先启动 daemon 并由 DSH 的 HUD 插件上报活动。Q 页没有额度余额、精确并发 Agent 数等 daemon 未提供的字段，不会用假数据补齐。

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
│           ├── index.html      # Aux Pane：唯一的动效开关
│           ├── motion-preference.js  # 同源动效偏好（localStorage + BroadcastChannel）
│           └── q/
│               └── index.html  # Q 版独立只读 HUD（单文件、无写入控件）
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
# 侧栏开关：http://127.0.0.1:4173/
# 独立 Q 版正式页：http://127.0.0.1:4173/q/
```

指定端口（Antigravity 运行时会自动注入 `PORT`）：

```powershell
$env:PORT=4200; node server.mjs
```

```bash
PORT=4200 node server.mjs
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
curl -I http://127.0.0.1:4201/q/               # 200，独立只读 Q 页
curl -I "http://127.0.0.1:4201/?cache=1"       # 200（查询串不再 404）
curl -I --path-as-is http://127.0.0.1:4201/../server.mjs   # 403
```

## 真实桌面核验边界（2026-12-26）

- 在真实 Chrome 桌面窗口内验证了 Q 页消费真实 DSH 活动，以及根动效开关与 Q 页的同源同步：暂停后 Q 页显示「动效已暂停 · 数据仍更新」，tokens 继续增长且与 daemon 快照一致；恢复后回到运行中。
- 该次 daemon 的 `nvidia-smi` 子进程受会话沙箱阻断，Q 页显示 `—`；GPU 真机读数仅以此前正常终端下的记录为准。
- **没有在真实 Antigravity Aux Pane 内完成独立渲染/点击核验**：这次未获得 Antigravity 桌面应用的操作授权。Chrome 同源标签的结果只证明 sidecar 根页面与 Q 页的真实浏览器行为，不能证明 Antigravity 宿主实际嵌入效果。
- 仓库外的 `D:\dsh-buliding\liquid-ai-hud-q-evidence\` 保存了真实桌面截图与记录；无头截图只用于布局与交互回归。

## 📄 License

MIT
