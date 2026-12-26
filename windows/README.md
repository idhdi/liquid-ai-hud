# Liquid HUD Windows 宿主

当前为 P1.5 诊断和 E-1 骨架。解决方案与原有 Web、daemon 和插件工程独立。需要 Windows x64 和 .NET 8 SDK。仅有 .NET 运行时不能构建。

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

### E-1 托盘预览

无参数运行仍为步骤 0 无界面自检。仅在需要验证托盘时手动运行：

```powershell
dotnet .\LiquidHud.Windows\bin\Release\net8.0-windows\LiquidHud.Windows.dll --tray
```

左键打开，右键菜单可打开或退出。面板按调用点所在屏幕工作区定位，失焦、Esc 或关闭按钮收起。此版本只显示未连接占位，不访问 daemon、不读取任务栏、不依赖 P1.5。当前仅完成编译与无参数启动检查。托盘宿主、键盘可达性、Explorer 重建、跨 DPI 定位和实际数据断线恢复须另行验收。
