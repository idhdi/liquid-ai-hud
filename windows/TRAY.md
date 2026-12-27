# Liquid AI HUD · Windows 静态托盘版

完整解压后双击 Start-HUD.cmd。需要 Windows x64 和 .NET 8 Desktop Runtime。脚本优先使用本机独立 SDK，其次使用系统 dotnet。蓝色 C 可能位于 ∧ 折叠区。左键打开、右键菜单退出。无参数 EXE 仅启动自检。请勿重复启动。

## 数据链路

DSH Desktop 状态桥接 → 本机 daemon → 只读托盘 HUD。三个组件独立运行。便携包仅含读数端。断开或 4 秒无有效读数时清空。在线待机说明服务有快照，不能证明 DSH 已上报活动。

1. 若本机 17861 尚无 HUD 服务，在仓库双击 windows/Start-Daemon.cmd，需 Node.js 18+。保持服务窗口打开，Ctrl+C 停止。不要与已运行的服务重复启动。该脚本只监听 127.0.0.1，不注册自启。
2. 确认 DeepSeek Harness 的 Liquid AI HUD 状态桥接已启用，目标为 http://127.0.0.1:17861。仓库链接安装在变更版本范围后需完全退出 DSH 并重新启动，使启动兼容性检查重新运行。压缩包安装的旧插件不随仓库更新。
3. 在 DSH 新会话生成长回答，观察思考中、流式输出、已完成和累计估算 tokens。停滞依赖真实数据条件，不保证每次出现。HUD 自身不启动 daemon，不发送活动报告。

## 图标自检

在具有 .NET 8 Desktop 的 PowerShell 终端中，进入解压目录执行：

```powershell
dotnet .\LiquidHud.Windows.dll --check-tray
$LASTEXITCODE
```

仓库构建后把 DLL 路径换为 windows/LiquidHud.Windows/bin/Release/net8.0-windows/LiquidHud.Windows.dll。自检临时注册真实图标，检查 Shell 返回值和非空矩形，再撤销退出。不订阅 SSE。0 表示已确认，3 表示未能确认。折叠时矩形可能指向 ∧。自检不能替代鼠标交互验证。

正常模式使用固定的窗口与图标 ID，在注册后及每隔 15 秒核验矩形。收到 TaskbarCreated 时重新注册。失败时按 250、500、1000、2000、4000 ms 间隔重试，持续失败会提示，确认后结束进程。在本机 D 盘构建目录直接运行 apphost EXE 曾发生注册失败，推荐使用 Start-HUD.cmd。
## 2026-12-27 收工记录

- P01 已恢复本地 daemon 和只读 SSE，GPU 温度及热层更新。DSH 核心已升级到 0.4.0-rc.1，旧插件范围不匹配，现保留旧范围并单独加入该版本。重启 DSH 后插件页确认组件运行中，回环地址正确。只观测到待机和累计估算 0，真实回答链路尚未验收。桌面工具因最小化和输入保护未能发送测试消息。
- P02 新增原生 Shell 图标注册、矩形校验、有限重试和健康检查。仓库 DLL、便携 EXE、便携 DLL 共 6 次自检通过。D 盘构建目录直接启动 EXE 仍失败，使用 Start-HUD.cmd。首次脚本实例后续退出原因未知，重新启动后连续三次确认图标有效且只有一条 SSE 连接。未验证 Explorer 重建及新菜单完整操作。
- Release 构建零警告零错误，Windows 218 项与桥接离线 8 项通过。日志和便携包留在仓库外。
- 下次先核对 daemon、插件和托盘进程，再用一次真实 DSH 新会话对照状态变化和累计读数。若仍为 0，分段检查插件事件接收、上报及 daemon 接收。随后复验托盘退出、重开和 Explorer 恢复。P2 保持锁定。
