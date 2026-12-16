# Liquid AI HUD 迁移收尾记录

本页记录 2026-12-15 至 2026-12-16 的迁移、验收和后续事项。日常启动与参数说明见[项目 README](../README.md)和 [daemon 文档](../server/README.md)。

## 独立仓库与工作区

HUD 的远端是 [idhdi/liquid-ai-hud](https://github.com/idhdi/liquid-ai-hud)，有自己的提交历史、分支和上游。Windows 上的日常检出位于 `D:\dsh-buliding\liquid-ai-hud`，目录内的独立 `.git` 负责版本记录。

外层 LiquidGlass-UI 工作区的 `.git/info/exclude` 保留 `liquid-ai-hud/`，因此外层 Git 不会把这个嵌套检出列为未跟踪目录。该规则是外层检出自己的配置。HUD 的代码和文档在独立仓库中提交。

旧目录的 880 个文件已完整备份到 `C:\Users\30398\Documents\Codex\2026-12-12\du\work\hud-old-backup-20261215`，并逐文件比较过内容。原有 13 张截图保留在项目的 Git 忽略目录中。

## 分支与合入顺序

- `main` 是正式分支。独立 lab 和 daemon 的基线通过 [PR #2](https://github.com/idhdi/liquid-ai-hud/pull/2) 审阅。
- `preview/*` 和测试分支只用于验收。待正式 PR 合入且预览分支无引用后，即可删除预览分支。
- 2026-12-16 核对时，远端 `main` 仍为 `9b74c14`。基线合入后，从新的 `main` 创建后续分支，再提交 [`c706d93` 的四个文件改动](https://github.com/idhdi/liquid-ai-hud/commit/c706d939518cf268642fdfd8b0ffd4613ca92a25)。慢客户端跨平台加固是后续测试改动，文档验收记录与发布状态见下文。

## 目录与入口

| 路径 | 用途 |
| --- | --- |
| `lab/` | 静态 HUD 和浏览器 lab |
| `server/`、`server/tools/` | 独立 daemon、GPU 采集以及 API、启动、加固和冒烟检查 |
| `tools/` | CDP 客户端、GPU HUD 检查和截图工具 |
| `spike/` | Wallpaper Engine 探针 |
| `sidecars/liquid_hud/`、`plugin.json` | Antigravity 插件及其独立侧栏服务 |
| `package.json` | npm 命令入口 |

daemon 声明支持 Node.js 18+，检查工具要求 Node.js 22+。本页的验收结果来自 Windows 上的 Node.js 26。

## 常用命令

在独立仓库根目录运行。冒烟检查需要先启动 daemon，在另一个终端运行。

```powershell
npm.cmd run daemon
npm.cmd run startup-check
npm.cmd run api-check
npm.cmd run hardening-check
npm.cmd run gpu-check
npm.cmd run gpu-hud-check
npm.cmd run smoke
```

`gpu-hud-check` 需要 Chromium 浏览器和可运行的 NVIDIA `nvidia-smi`。可用 `HUD_CHROME_PATH` 指定浏览器。

## 验收记录

2026-12-15 在 Windows 上对测试提交 `c706d93` 完成整套验收。

| 检查 | 结果 |
| --- | ---: |
| `startup-check` | 6/6 |
| `api-check` | 14/14 |
| `hardening-check` | 7/7 |
| `gpu-check` | 12/12 |
| `gpu-hud-check` | 7/7 |
| `smoke` | 13/13 |

用户实测 GPU HUD 检查运行前后 `%TEMP%\hud-gpu-check-*` 数量为 **7 → 7**。随后确认没有相关进程在用这些目录，手工删除 7 个旧 profile，释放约 53.3 MiB。用真实 Chrome 复跑通过 7/7，目录数量为 **0 → 0**。

2026-12-16 在本地验收慢客户端测试加固。Windows 连跑五次均为 7/7，用时 0.63–0.87 秒。另用较低的上报次数上限验证了失败诊断。该加固当时尚未推送。

## 已知限制与本地同步

- 本地 HTTPS 和 IPv6 回环来源当前返回 403。开发 lab 时使用已允许的 IPv4 回环 HTTP、localhost HTTP 或受支持的 `file://` 客户端。
- 原慢客户端测试受内核回环缓冲区大小影响。本地加固版把测试连接的快照留在 Node 写队列中，生产 daemon 的 256 KiB 上限未变。Linux 和 macOS 尚未实测。
- 脚本退出时只清理本次创建的 profile。启动时无自动清扫。遇到旧目录残留时，先确认没有进程使用对应目录，再手工清理。

在原路径直接更新当前分支。初次接入真实 GitHub 上游后，已实测 `git pull --ff-only` 成功。

```powershell
Set-Location 'D:\dsh-buliding\liquid-ai-hud'
git status --short --branch
git pull --ff-only
```

预览分支验收结束后，用 `git fetch origin` 更新远端引用，再切换到正式分支并执行 `git pull --ff-only`。如果本地尚无 `main`，先用 `git switch --track origin/main` 创建跟踪分支。浏览器配置、生成截图和上报日志继续保留为本地文件。
