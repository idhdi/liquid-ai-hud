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

### 当前路线（2027-01-01）

- 交付线已完成 E-2 静态版收口及 E-2.1 稳定性补丁。V1 静态玻璃与 V2 呼吸光已接入，V3 本机核心验收通过。
- 数据只读 `/events`；`idle / thinking / streaming / done / stalled / offline` 之外的状态无权威来源就不显示；`streaming` 明确标“流式输出”，`queue` 不是 Agent 数，`tokensTotal` 只标累计估算；缺失显示 `—`，合法 0 保留，断线清空旧值。
- 资源与降级：含子进程私有工作集目标不超过 100 MiB；隐藏时零动画帧；动效暂停不影响 SSE、读数、离线看门狗与重连；高对比、关闭透明、省电、减少动态效果时用实色/静态提示，状态不能只靠颜色。
- 几何线（S2，2027-01-01）：P1.5 仍未通过。主屏 2560×1600、150% 的 360 秒只读复测中，完整相邻间隔 p50/p95/p99 为 31.20/46.95/62.71 ms。最长 249.85 ms，其中缓存读取 195.10 ms、计划等待 49.61 ms。363 次缺锚均为四组同时无节点。用户确认 13 轮，截图识别 35 段位置变化，严格/扩展时间配对分别 20/35、28/35，不能当作逐动作验收或稳定空间可显示率。事件可靠性、每配置 ≥30 次独立核对和 ≥95% 均未证实。已补缓存子树和前台诊断，详见下方项目日志。证据在仓库外 S2。未进入 G1，G2 需另批，P2 锁定；一次确认把真实占用判为空闲即永久停用覆盖路线 A。
- P2 覆盖窗保持锁定：P1.5 过关、E 已交付、用户另行明确批准，三者齐备才推进；一次把真实占用判为空闲即永久停用 A。
- 视觉架构研究（HCT × OKLCH、Glass Surface 许可与实现、三条路线、真实桌面折射、资源口径）见 [visual-architecture-research.md](visual-architecture-research.md)，是决策依据，不是实现授权。当前不引入 HCT/MCU；React Bits 只借鉴原理，不复制或移植代码；WebView2 仅作按需对照原型；真实桌面折射另立 opt-in 探索。

### E-2 静态只读托盘 HUD

托盘使用、自检与逐日收工记录见 [TRAY.md](TRAY.md)。

在 windows 目录执行以下命令。无参数运行仍是无界面启动自检。使用便携包时先完整解压，双击 Start-HUD.cmd，依赖 Windows x64 .NET 8 桌面运行时。没有开机自启。

```powershell
dotnet .\LiquidHud.Windows\bin\Release\net8.0-windows\LiquidHud.Windows.dll --tray
```

左键蓝绿色托盘图标或右键选“打开状态面板”。图标可能位于通知区域的折叠菜单。面板按调用点工作区定位。点击“详细读数”展开，Esc、失焦或关闭按钮只收起面板，右键图标选“退出”才会结束进程。

- 每个托盘进程只有一个 Feed。仅 GET http://127.0.0.1:17861/events，不启 daemon，不写入，不使用系统代理、重定向、Cookie 或请求总超时。关闭面板不停止订阅。
- 首个有效快照前显示连接中。连接失败、流结束、连续 4 秒没有有效数据均清空并显示离线。只接受完整的 init 和 snapshot；注释心跳、非法 JSON、未知状态不续期。退避从 0.5 秒倍增，最多 8 秒。daemon 恢复后自动重试。
- idle、thinking、streaming、done 对应待机、思考中、流式输出、已完成。streaming 的 stalled=true 表示流式停滞。吞吐单位 tokens/s，queue 是队列长度。详情含累计估算 tokens、温度（可用 GPU 优先，否则使用上报值）与热层。缺失值显示 —，合法的 0 保留。没有额度或智能体计数。
- E-2 基线不含玻璃材质和呼吸灯。当前托盘版仍独立于观察器，不显示任务栏覆盖。P2 仍锁定。

### E-2 回归

`dotnet test LiquidHud.Telemetry.Tests -c Release --no-restore` 包括 11 项解析验证及 3 项临时回环端口集成测试。测试端口由操作系统分配，使用合成事件，验证断开、重新监听、心跳失效、无响应头与退出清理。无需启动现有 daemon。真实 DSH 业务验收需已有的 daemon 和上报来源。

### E-2 验收记录（2026-12-27 ~ 2026-12-28，预览未放行）

- .NET SDK 8.0.428 按上方命令离线构建 Release，0 警告、0 错误。Layout 204 项，Telemetry 14 项（11 项解析与校验、3 项回环），共 218 项通过，失败和跳过均为 0。
- 仓库外补测覆盖无监听、服务恢复、连续 EOF 退避至 8 秒、面板重开 5 次复用连接、关闭期间继续接收、重开显示最新值、断线清空和释放连接。临时回环和 WPF 组件测试不计为真实 DSH 或鼠标验收。
- 单屏 2560 × 1600、150% 下，解压后的便携版在折叠区可见。Shell 返回有效矩形，实际面板三次打开和收起，离线时读数为 —。仓库 Release 目录直接启动的两个实例没有取得图标矩形，原因未定。若找不到图标，先检查折叠区与进程，避免反复启动。
- 便携版离线交互 36 次采样，无子进程，私有工作集峰值 41.68 MiB，WS 峰值 138.57 MiB。100 MiB 目标按含子进程私有工作集判定，仅本次样本达标。首次消息循环空闲约 289 ms，未测首次可点击延迟。
- 2026-12-27 20:29 真实 DSH 在线验收：使用已启用 Liquid AI HUD 桥接插件的会话，E-2 面板收到正式 daemon 的在线待机与 GPU 37°C。
- 2026-12-27 20:30 复核：Release 单节点构建 0 警告、0 错误；直接运行测试程序，Layout 204 项与 Telemetry 14 项（11 项解析与校验、3 项回环）全部通过；无参数启动自检退出码 0；Observer 的 test_timeline.py 7 项与 test_metrics.py 3 项通过。
- 2026-12-28 真实 DSH 会话复验（P01）：DSH Desktop 新会话只发送一条授权请求，独立只读 Feed + StatusPanel.Render 采样依次记录思考中、流式输出、已完成、待机。19:55:36.237 流式输出累计估算 2，19:55:36.856 完成时 280，吞吐随后达到 93.3 tokens/s；19:55:39.462 回到待机，吞吐归零，累计仍为 280；队列为 0，GPU 温度约 50°C。该会话未触发真实停滞，没有直接调用上报接口。后续独立采样捕获约 47 ms 的停滞标记并恢复流式输出，面板显示未核实，详见 [TRAY.md](TRAY.md)。
- 2026-12-28 托盘与资源（P02）：仓库 DLL 启动，Shell 图标矩形连续有效，托盘进程只有一条 SSE 连接（诊断进程单独订阅）。在线待机 10 次补采含 conhost 的私有工作集均值 11.93 MiB、峰值 11.96 MiB；不覆盖打开面板和生成中的峰值。读数来自面板组件采样，未目视核对每个过渡帧。

### E-2 静态版交付验收（2026-12-29）

本机五项必过项已通过。E-2 静态版可独立交付。Explorer、DPI、资源及隐藏基线采自 E-2，退出与重开在 E-2.1 补验。原始记录保存在仓库外的 E2-gate 和 E21 目录。

| 必过项 | 结论 | 证据与缺口 |
| --- | --- | --- |
| 托盘交互与生命周期 | 通过 | 人工确认左键打开、右键打开、详情展开/收起、Esc、失焦和关闭成功。多次开合后宿主仍为单连接。右键退出后记录到 exit，旧 PID 和子进程均未检出。默认入口重开后图标注册成功，保持一条 SSE。 |
| Explorer 重建 | 通过 | 实际重启一次，Explorer 11868 → 31432。重启前后 Shell_NotifyIconGetRect 均成功，HUD PID 31096 未变，每次采样均有一条到本地服务的连接。 |
| 可用 DPI | 本机通过 | 2560×1600，144 DPI（150%），工作区 2560×1528。折叠 516×366、展开 516×516，全部可见样本均在工作区内。 |
| 资源峰值 | 通过 | 含子进程，约每秒采样。私有工作集采样峰值 44.82 MiB，低于 100 MiB。普通 WS 单列，不使用相同阈值。 |
| 隐藏基线 | 通过 | 关闭后 TrayHost 清空窗口引用，无宿主动画或 CompositionTarget.Rendering 订阅。ShellIcon 正常检查周期 15 秒，注册异常时另有重试。21:02:44–21:03:00 进程树累计 CPU 时间增量为 0（计数器精度内），Feed 保持连接。未做逐帧计数。 |

**已知限制与条件性复验**　真实停滞标记已采到，面板显示和恢复待自然复验。仓库内直接启动 apphost EXE 注册失败原因未定，使用 Start-HUD.cmd、DLL 或便携包入口。100%、200% 和跨屏未测，有条件时补验。V3 已补测隐藏时的光效更新计数。P2 保持锁定。

#### 进程树资源实测

| 本地时间 | 场景 | 私有工作集峰值 MiB | WS 峰值 MiB | CPU 时间增量 s | 线程峰值 |
| --- | --- | ---: | ---: | ---: | ---: |
| 21:01:25–21:01:41 | 打开待机 | 34.67 | 144.20 | 0.0625 | 23 |
| 21:00:48–21:01:24 | 展开详情待机 | 37.14 | 145.61 | 0.4063 | 27 |
| 21:06:05–21:06:30 | 真实生成，详情展开 | 31.04 | 144.74 | 0.1094 | 27 |

表内为连续观测片段。全程私有工作集最高值出现在首次展开附近。独立只读订阅于 21:06:15 记录到 streaming。通过宿主 PID 统计到 17861 的已建立连接，独立订阅不计入。采样可能漏掉间隔内的瞬时变化。

### E-2.1 稳定性补丁

同一会话重复启动会唤醒已有面板。升级前请先退出旧版。可用 `--tray --open` 验收首次打开，`--diagnostics` 仅在显式指定仓库外新文件时启用。独立测试未纳入解决方案，请在 windows 目录运行 `dotnet test LiquidHud.Windows.Tests -c Release`。详见[测试说明](LiquidHud.Windows.Tests/README.md)。

### V1–V3 视觉预览（2026-12-30）

使用 Start-HUD.cmd 启动。右键勾选“暂停动效”保留静态状态提示和读数，取消勾选即可恢复。退出后重置。离线时清空光效，待机只显示微光。默认关闭诊断。

- LiquidHud.Visual 提供材质及光效状态计算。面板打开时读取外观策略，按主题、尺寸和缩放复用玻璃底图。高对比、关闭透明、远程桌面、省电或无硬件加速时选择实色。系统减少动态效果时停用动画。
- 诊断开启时，light 事件随数据刷新限频采样，窗口开关和暂停切换额外采样。ticks 为计时回调，frames 为回调中实际改变光层透明度的次数，draws 为光层 OnRender 调用。计数跨面板开合累计，比较同一进程内的差值。静态状态切换可能触发重绘。计数不代表桌面合成器帧率。
- Release 测试共 236 项通过。解决方案内 Layout 204、Telemetry 14、Visual 13，另跑 LiquidHud.Windows.Tests 5 项。详见[本机验收与复验边界](TRAY.md)。

<a id="s2-log"></a>
### 2027-01-01 项目日志 · S2 几何门禁

- **定位**　120 秒诊断中 83 次缺锚均只剩任务栏根。浅层 RawView 正常态 1 次有 3 个直接子节点，异常态 2 次均为 0。常规 ControlView 过滤不足以独立解释现象，提供方、代理与缓存时序仍待区分。前轮额外一段缺失没有对应的人工操作记录，末次读取后约 32 秒无新样本，不能确认何时恢复。
- **处理**　新增匿名缓存统计、前台检查和离线对账。普通 P1 保持原调度。诊断模式独立选择浅层对照或 3 秒延迟确认，复用既有读取次数。即使单次读取恢复完整锚点也继续隐藏。详见[观察器验收记录](LiquidHud.Observer/README.md)。
- **实机补验**　最后两轮共 300 秒，安排 5 次延迟确认，2 次执行时仍仅根，3 次由前台事件提前取消（距稳定读完成约 276、876、2506 ms）。旧调用未执行，425 次缓存调用逐一对应，峰值在途 1，日志零丢弃。原始日志、局部截图和人工对照留在仓库外。
- **验证**　Release 构建 0 警告、0 错误，解决方案测试 231/231，Observer 离线测试 17/17。未捕获自然静默恢复，未证明事件可靠性及稳定空间可显示率。P1.5 未通过，G1、G2 未进入，P2 锁定。
