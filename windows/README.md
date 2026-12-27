# Liquid HUD Windows 宿主

当前为 P1.5 诊断和 E-2 只读托盘版。解决方案与原有 Web、daemon 和插件工程独立。需要 Windows x64 和 .NET 8 SDK。仅有 .NET 运行时不能构建。

- **LiquidHud.Windows** 使用 WPF。无参数启动时检查 Dispatcher 线程及 STA 状态，成功返回 0，失败返回 1，随后退出。不创建可见窗口，不注册托盘或任务栏组件，不读取系统布局，不连接 daemon。
- **LiquidHud.Layout** 是仅做几何与时序判定的 net8.0 类库。
- **LiquidHud.Layout.Tests** 使用 MSTest。覆盖项目边界、合成布局、连续帧与局部 DIP 取整。

## 构建与验证

在 windows 目录打开 PowerShell。若已有系统级 .NET 8 SDK，可直接用 dotnet 命令。本机使用独立 SDK 时，在当前 PowerShell 会话设置以下变量，不需修改系统 PATH。

```powershell
$base = Join-Path $HOME 'AppData\Local\LiquidHud'
$env:DOTNET_ROOT = Join-Path $base 'dotnet-8.0.428'
$env:DOTNET_CLI_HOME = Join-Path $base 'cli'
$env:NUGET_PACKAGES = Join-Path $base 'packages'
$env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = 'false'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$env:PATH = "$env:DOTNET_ROOT;$env:PATH"
```

首次还原需要 NuGet 网络访问。还原后，构建、测试和启动检查均可以离线完成。

```powershell
dotnet restore LiquidHud.sln --source https://api.nuget.org/v3/index.json
dotnet build LiquidHud.sln -c Release --no-restore
dotnet test LiquidHud.sln -c Release --no-build --no-restore
dotnet .\LiquidHud.Windows\bin\Release\net8.0-windows\LiquidHud.Windows.dll
$LASTEXITCODE
```

最后一条输出应为 0。无界面、立即退出是当前预期行为。后续 P1 单独评审，P2 覆盖真实任务栏前必须单独获得批准。

## P0 离线布局

调用 `TaskbarLayout.Evaluate(sample, clock, previous)`，按显示器分别传入上一份完整 Decision（包括隐藏结果）。首次传 null。函数不取系统时间、不访问屏幕或网络。使用同一单调时基的毫秒时间，Explorer 代次与布局版本从 1 开始；版本表示布局失效代次，连续稳定采样期间不递增。消费结果前必须重新核对最新代次、版本及时效，不能把过期结果继续显示。

- Sample 的坐标是虚拟桌面物理像素，矩形左闭右开、上闭下开。Sizes 各字段使用整数 DIP，按屏 DPI 向上换算。Rect.ToLocalDip 使用物理窗口原点，occupied 为 true 时向外取整，否则向内取整。空矩形返回 null。
- Complete 仅在上游已确认清单完整、控件身份可靠时为 true。只支持占满对应屏幕底边的常显水平居中栏，要求唯一可见 Start。未知可见控件、可见性缺失、完全越界均隐藏。部分越界按栏裁切；OtherKnown 只用于明确识别的其他控件。
- 可用范围止于 Start、Search 和 Apps 中最左边界之前。水平安全距同时用于屏幕左端和占用外扩。优先档位，再取最靠左的连续段；高度在栏内居中。Free 是整个可用段，Bounds 是组件实际矩形，两者均为物理像素。隐藏时都为空。
- 回宽后候选位置、尺寸、档位、版本、DPI 和屏幕几何需稳定 300 ms；样本间隔超过 500 ms 重新计时。缩窄立即重新选位或降档，首次可信输入没有等待期。参数仅为离线基线。

还原依赖后可单独重跑 P0，不构建或启动 WPF。省略报告变量即可只运行测试。

```powershell
$env:LIQUIDHUD_P0_REPORT = Join-Path $PWD 'P0-report.md'
dotnet test LiquidHud.Layout.Tests -c Release --no-restore
Remove-Item Env:LIQUIDHUD_P0_REPORT
```

逐例结果见 [P0-report.md](P0-report.md)。这些测试不证明 UI Automation 提供的几何完整，也不验证真实窗口行为。

## 两条独立推进的路线

1. 几何线：P1.5 限时只读诊断 → 人工对照与事件可靠性评审。诊断模式和回放说明见 [Observer](LiquidHud.Observer/README.md)。
2. 交付线：E-1 托盘面板骨架 → E-2 只读接入及独立交付。即使 A 被永久禁用，E 也要继续可用。
3. 只有 P1.5 过关、E 已交付、用户另行批准三项全部满足，才可推进 P2 静态覆盖 → P2 呼吸光 → P3 交互与真实数据。当前 P2 锁定。

### E-2 静态只读托盘 HUD

在 windows 目录执行以下命令。无参数运行仍是无界面启动自检。使用便携包时先完整解压，双击 Start-HUD.cmd，依赖 Windows x64 .NET 8 桌面运行时。没有开机自启。

```powershell
dotnet .\LiquidHud.Windows\bin\Release\net8.0-windows\LiquidHud.Windows.dll --tray
```

左键蓝绿色托盘图标或右键选“打开状态面板”。图标可能位于通知区域的折叠菜单。面板按调用点工作区定位。点击“详细读数”展开，Esc、失焦或关闭按钮只收起面板，右键图标选“退出”才会结束进程。

- 每个托盘进程只有一个 Feed。仅 GET http://127.0.0.1:17861/events，不启 daemon，不写入，不使用系统代理、重定向、Cookie 或请求总超时。关闭面板不停止订阅。
- 首个有效快照前显示连接中。连接失败、流结束、连续 4 秒没有有效数据均清空并显示离线。只接受完整的 init 和 snapshot；注释心跳、非法 JSON、未知状态不续期。退避从 0.5 秒倍增，最多 8 秒。daemon 恢复后自动重试。
- idle、thinking、streaming、done 对应待机、思考中、流式输出、已完成。streaming 的 stalled=true 表示流式停滞。吞吐单位 tokens/s，queue 是队列长度。详情含累计估算 tokens、温度（可用 GPU 优先，否则使用上报值）与热层。缺失值显示 —，合法的 0 保留。没有额度或智能体计数。
- 本版不依赖观察器，不显示任务栏覆盖，不实现玻璃材质或呼吸灯。P2 仍锁定。

### E-2 回归

`dotnet test LiquidHud.Telemetry.Tests -c Release --no-restore` 包括 11 项解析验证及 3 项临时回环端口集成测试。测试端口由操作系统分配，使用合成事件，验证断开、重新监听、心跳失效、无响应头与退出清理。无需启动现有 daemon。真实 DSH 业务验收需已有的 daemon 和上报来源。

### E-2 验收记录（2026-12-27，预览未放行）

- .NET SDK 8.0.428 按上方命令离线构建 Release，0 警告、0 错误。Layout 204 项，Telemetry 14 项（11 项解析与校验、3 项回环），共 218 项通过，失败和跳过均为 0。
- 仓库外补测覆盖无监听、服务恢复、连续 EOF 退避至 8 秒、面板重开 5 次复用连接、关闭期间继续接收、重开显示最新值、断线清空和释放连接。临时回环和 WPF 组件测试不计为真实 DSH 或鼠标验收。
- 单屏 2560 × 1600、150% 下，解压后的便携版在折叠区可见。Shell 返回有效矩形，实际面板三次打开和收起，离线时读数为 —。仓库 Release 目录直接启动的两个实例没有取得图标矩形，原因未定。若找不到图标，先检查折叠区与进程，避免反复启动。
- 便携版离线交互 36 次采样，无子进程，私有工作集峰值 41.68 MiB，WS 峰值 138.57 MiB。100 MiB 目标按含子进程私有工作集判定，仅本次样本达标。首次消息循环空闲约 289 ms，未测首次可点击延迟。
- 待验收：注册差异、逐项确认左右键菜单、展开、Esc、失焦、关闭和正常退出无残留，Explorer 重建、跨屏、100% / 200% DPI、隐藏帧计数、在线资源与真实 DSH 长回答和停滞。观察时 17861 无监听。P2 保持锁定。
