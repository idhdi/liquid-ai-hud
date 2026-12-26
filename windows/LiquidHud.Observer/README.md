# P1 主屏任务栏观察器

单独构建，未加入默认解决方案。面向 Windows 11 主屏、底部水平居中、常显、有天气按钮的基线。进程只在指定时段运行。无可见界面、无覆盖、无输入合成、无 Explorer 注入，不写入注册表。隐藏消息接收窗只接收系统广播。UIA 工作线程为独立 MTA，采集不调用网络接口。

## 执行

只在获准的桌面环境执行。按上级 README 设置当前会话的 SDK 和已还原的离线包目录，在本目录使用 PowerShell 完成构建。参数为时长（5–900 秒）与一个尚不存在的 JSONL 文件路径。原始日志和标注放在仓库外。

```powershell
dotnet build -c Release --source $env:NUGET_PACKAGES --disable-build-servers
$log = Join-Path $env:TEMP "P1-$([guid]::NewGuid()).jsonl"
dotnet .\bin\Release\net8.0-windows\LiquidHud.Observer.dll 210 $log
python -B summarize.py $log
```

汇总器将 P1-labels.csv 和 P1-summary.md 写入首份日志所在目录。使用空输出目录，避免覆盖已有的标注。支持多个按时间排序的日志。汇总仅比较已观察到的矩形，不能判定真实桌面空白。

## 检查逻辑和约束

- Shell.cs 核对当前会话中 Explorer 可执行文件路径、进程启动时刻、主屏、系统任务栏矩形、自动隐藏、DPI 和前台覆盖。读取 TaskbarAl 仅作提示。缺失时要求实际 StartButton、其左侧 WidgetsButton 和跨过屏幕中线的应用组；不从屏宽反算开始位置。此规则仍须人工确认。前台覆盖判据可能保守拒绝。
- Geometry.cs 只缓存类型、AutomationId、离屏属性和矩形。ID 仅输出白名单及归一化类别。结构容器按可见子项去重，应用组使用包围盒。有可靠矩形但无法分类的可见控件计为整块占用；可见几何缺失、矛盾或缺关键锚点时拒绝。OtherKnown 在这里表示边界已知且禁止占用。
- Program.cs 使用进程外 WinEvent、UIA 结构与几何事件及系统广播，立即递增版本并使旧候选失效，75 ms 合并后读取。稳定时每 3 秒检查环境，不按固定频率扫描 UIA。恢复候选需要一次 320 ms 后复测。采样超过 500 ms 或代次、环境变化时丢弃。候选只供查验，不能当作显示许可。
- 日志不含窗口标题、进程号、完整控件层次、任意应用标识或截图。事件时间戳按毫秒记录，真实分辨率受系统时钟影响。eventLag 为空表示缺少独立源时间，不能按零处理。withdrawMs 只衡量回调到内存失效。eligible 样本需独立人工对照。
- 人工应记录每次操作时刻、是否确实改变布局、稳定后有无足够空白、候选是否与实际占用相交。只切前台、重复事件、同一布局的恢复复测均不算新变化。按每个配置至少 30 次独立变化评审。稳定有空间的轮次中，成功给出安全位置的比例须达到 95%。任何确认误放永久停用 A。事件可靠性未过关禁止 P2。

## P1.5 独立诊断模式

在本目录使用同一 SDK 和 Release 构建，显式增加 `--diagnose`。省略此选项时仍走原来的 P1 75 ms 合并路径。诊断不建立候选窗，不运行 E，不读取窗口标题或记录原始应用标识。仅写仓库外日志。下列调用需要用户授权的实际观察窗口。

```powershell
$log = Join-Path $env:TEMP "P15-$([guid]::NewGuid()).jsonl"
dotnet .\bin\Release\net8.0-windows\LiquidHud.Observer.dll --diagnose 180 $log
python -B timeline.py $log
```

回放文件与输入同名，扩展名为 html。仅对本程序新生成的日志使用。分类单元测试可独立运行 `python -B test_timeline.py`。

- 时间单位为 ms。用诊断模式的单调时钟 received、invalidated、start/end、begin/end、complete 对齐；外层 ms 属于进程相对时间，at 是写入墙钟，不要跨时基相减。eventLag 来自 WinEvent 的粗粒度系统时钟，null 未知。memoryInvalidationMs 只衡量接收到内存版本失效，不代表屏幕撤窗耗时。
- 独立 MTA 线程串行读取，call 和 return 通过 id 匹配。每个 read 的 call 指向一次完整缓存读取，不跨缓存拼接。begin/end 表示读取区间，内部不同控件仍可能异步更新。anchors 区分缺失、离屏与可见；Apps 聚合应用按钮，occupied 采用原 P1 更保守的占用范围，另含任务视图。批次号用于区分事件突发，不等同于一次人工动作。
- 几何、结构、前台等事件触发最长 1200 ms 突发，目标间隔 16 ms。每次读取后留出至少 4 ms 及耗时的 25% 作为间歇，跳过错过的节拍。突发结束后 1000 ms 内不再开新突发，仍记录事件并在安静后复核。界限约束新读取的调度，不强行终止已进入的同步调用。耗时、跨版本和锚点缺失要逐次检查。
- 稳定端点要求相隔至少 300 ms 的两次完整有效读取，版本与环境一致、四类实际矩形相同。短暂位移后回原位与稳定位置改变分别标注。采样内无几何变化仅表示未观测到，不等于证明只是光效。对照时应记录动作时刻和目视结果，缺帧区间不插值。
