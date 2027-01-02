# Liquid AI HUD 视觉架构研究：HCT × OKLCH、玻璃材质与 Windows 实现路线

> 调研日期：2026-12-27。范围是技术评估与决策依据，不是新的实现授权。
>
> 当前边界：E-2 静态只读托盘 HUD 正在独立推进，现有说明明确不包含玻璃或呼吸灯；P2 仍锁定。本报告不改变 Q 版正式页、daemon 协议或任务栏门禁。
>
> 证据口径：已只读检查仓库中的颜色定义和视觉路线，并核对截至调研日的参考项目文档、许可证与实现源码快照。未制作三条路线的可运行原型，也未做性能基准；文中的资源评级是架构成本判断，不是实测结果。

## 0. 结论摘要

图片中的四层方向成立：**色彩计算引擎 → 玻璃材质 → 状态动效 → 宿主展示**。但要补一层明确的合成与布局契约，并避免把参考项目的演示级实现直接当成产品方案。

1. **HCT 与 OKLCH 是协作关系，不是替代关系。** HCT 适合生成有明暗层级的色调角色，在深色/浅色、对比度档位间求解候选颜色；OKLCH 适合作为跨 Web 与原生渲染器共享的语义 token 空间。当前 Q 页的固定深色语义色继续用 OKLCH 即可，引入 HCT 的收益要到“动态主题/系统取色”真正立项时才成立。
2. **语义色不能随壁纸任意变色。** HCT 动态主题应主要驱动中性表面、描边和文字层级；待机、思考、流式输出、完成、停滞、离线等状态保留固定色相与固定图标/文字。玻璃的明暗变化不能改变状态含义。
3. **React Bits 当前 Glass Surface 已是重型实现。** 截至 2026-12-26 的最新源码快照采用 Canvas 2D 把页面/DOM 画成纹理，再用 WebGL2 着色器完成折射、色散、磨砂和边缘高光；旧资料中的 `renderer: auto | svg | webgl` 双路径不能代表当前版本。它适合交互式展示，不适合常驻任务栏小组件，也不应原样移植。
4. **许可结论不同。** Material Color Utilities 是 Apache-2.0，可按条件复用；React Bits 是 MIT + Commons Clause，可放入应用/网站/产品，但不能单独、打包或作为“移植版”出售、再许可、再分发组件本身。本项目应只借鉴原理，不复制或翻译其组件代码。
5. **三条路线里没有一条能直接让普通窗口玻璃弯曲“窗口后面的真实桌面”。** Web、WebView2 的滤镜处理页内或宿主提供的背景；Windows 的 backdrop/host backdrop 提供系统合成材质或模糊，但应用不能回读这些像素，合成效果也只接受内置效果，不能指定自定义着色器。自定义的真实桌面折射必须额外截取屏幕或桌面再着色，不属于普通“透明窗口 + 滤镜”。
6. **实现建议：** E 的后续视觉优先保留纯 WPF 原生渲染，用缓存的合成玻璃底图和独立边缘光层；Q 页的折射只考虑页内自备背景，主流浏览器保留静态玻璃降级。WPF + WebView2 仅在“与 Q 页复用同一套 WebGL 玻璃值得其进程与功耗成本”时做受控原型；Direct2D/DirectComposition 留给 E 纯 WPF 达不到效果/资源目标，或将来 A 覆盖窗获批后的独立阶段。

## 1. 参考项目的实际内容与可复用边界

| 参考 | 实际提供的能力 | 许可证（2026-12-27 核对） | 对本项目的复用结论 |
| --- | --- | --- | --- |
| [Material Color Utilities](https://github.com/material-foundation/material-color-utilities) | HCT/CAM16 色彩工具、色调板、动态配色方案、对比度与取色算法 | [Apache License 2.0](https://github.com/material-foundation/material-color-utilities/blob/main/LICENSE) | 可按 Apache-2.0 条件复用算法和官方库。保留版权与许可声明；修改的文件要显著标注；分发时附带许可证。用于 Web 时优先官方 npm 包，不用非官方移植来扩大信任面。 |
| [React Bits](https://github.com/DavidHDev/react-bits) | 动效 React 组件集合；Glass Surface 是其中一个液态玻璃表面组件 | [MIT + Commons Clause](https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md)，SPDX 为 `NOASSERTION`，不能当作普通 MIT 项目处理 | 可用于应用/网站/产品，包括商业项目和客户项目；但不得出售、再许可、再分发组件本身，无论是单独、打包还是移植版。对公开仓库的 HUD，最稳妥的是不贴源码、不贴资源、不做代码翻译，只按公开原理独立实现。 |
| [Glass Surface 展示页与注册表源](https://reactbits.dev/components/glass-surface) | 展示效果与组件分发；当前注册表直接提供完整实现 | 同属 React Bits 仓库 | 适合验证观感和理解参数含义，不是可直接依赖的轻量组件。不要把演示代码中的 DOM 捕获、Canvas 和着色器整套搬进 HUD。 |

补充事实：

- Material Color Utilities 官方提供 Dart、TypeScript、Java、C++ 等实现；官方仓库没有可直接作为本项目默认依赖的 C#/.NET 实现。npm 最新查询为 `@material/material-color-utilities@0.4.0`，包元数据同样标注 Apache-2.0。
- React Bits 的 MIT 部分允许修改与商用，但 Commons Clause 的限制对象包括组件本身及“移植版”。本项目自身许可证也不能自动消除这项上游限制。这里不是法律意见；若将来确实要复用其代码，应单独做许可评审并保留来源记录。

## 2. HCT 动态配色与现有 OKLCH 体系

### 2.1 两套坐标解决不同问题

| 维度 | HCT | OKLCH |
| --- | --- | --- |
| 来源 | CAM16 的色相、彩度，加 CIELAB 的 L* 作为 tone | OKLab 的极坐标形式：L、C、H |
| 主要用途 | 色调板生成、角色配色、取色后的主题推导；MCU 主要输出 sRGB/ARGB 供消费 | 现代 CSS 原生颜色空间、跨界面语义 token、平滑插值与透明度混合 |
| “亮”的含义 | tone 是 CIELAB L*，按明度层级选色很方便 | L 是 OKLab 感知亮度；与 HCT tone 数值不相等 |
| 色相可互换吗 | **不能。** HCT hue 不等于 OKLCH hue | **不能。** 不能把现有 `205/272/186` 等直接填给 HCT |
| 本色域 | MCU 输出 sRGB；超出 sRGB 的颜色会被处理到可用范围 | 可表达广色域，但最终仍受显示与浏览器色域限制 |
| .NET/WPF | 没有官方 .NET 实现；官方库可生成静态结果 | WPF 不原生解析 `oklch()`，必须解析成 sRGB 或其他可用颜色 |

官方文档也明确说明：HCT 提供 hue/chroma/tone 的建模，MCU 的大部分计算在 HCT 中进行，最后转换成 sRGB 使用；tone 决定文字与容器之间的对比层级。HCT 的优势是“先定明度层级，再在色相与彩度上取色”，这比直接把颜色沿亮度轴调暗/调亮更容易维护深色/浅色主题。

### 2.2 当前 Q 页已有的 OKLCH 资产

[Q 版正式页](<../sidecars/liquid_hud/web/q/index.html#L22-L31>) 已定义：

| 语义 | 当前 OKLCH | 含义 |
| --- | --- | --- |
| 待机 | `oklch(0.84 0.08 205)` | 冷青，低彩度 |
| 思考 | `oklch(0.82 0.12 272)` | 蓝紫 |
| 流式输出 | `oklch(0.91 0.13 186)` | 青蓝；不能标成“工具执行中” |
| 完成 | `oklch(0.87 0.13 156)` | 翠绿 |
| 连接中 | `oklch(0.86 0.13 90)` | 黄 |
| 热层 | `oklch(0.84 0.14 55)` | 琥珀/橙 |
| 离线 | `oklch(0.73 0.025 235)` | 低彩度冷灰 |
| 正文三级 | `0.97/0.87/0.77`、低彩度 220 | 冷偏中的中性文字层级 |

现有页面已经用 `color-mix(in oklch, ...)` 做半透明描边、背景与状态光。它没有 HCT，也不需要 HCT 才能成立。`oklch()` 已是 Baseline 2023 能力，当前 Chrome/Edge/WebView2 可用；为旧环境或高对比模式提供 sRGB/实色降级仍是必要的，不能假设所有宿主支持相同色域和混色。

### 2.3 推荐的协作契约

把颜色分成“生成的底层角色”和“手写的语义层”：

```text
主题种子（sRGB：手动选色 / 系统强调色）
        │
        ▼
HCT 角色生成（只在启动、主题或对比度变化时算）
  中性 / 表面 / 容器 / 描边 / 文字明暗层级
        │  ARGB → 经明确转换得到 OKLCH
        ▼
OKLCH Token 表（版本化、可快照）
   --surface-*  --outline-*  --text-*
        +
固定的状态语义 Token
   --state-idle / thinking / streaming / done / stalled / offline
        │
        ├─ Web：CSS 自定义属性（另给 sRGB/实色回退）
        └─ WPF/Direct2D：解析后的 sRGB 数值，WPF 用 Color/画刷，D2D 用浮点 RGBA
```

具体规则：

1. **HCT 只负责生成角色，OKLCH 保留为共享 token 的书写与检查空间。** 流程是 HCT 选角色 → MCU 得到 sRGB → 自己用明确的 sRGB → 线性 sRGB → XYZ(D65) → OKLab → OKLCH 转换写出 token。不要把 HCT 的三轴直接改名为 OKLCH 三轴；也不要把 OKLCH 的 hue 直接喂给 HCT。
2. **语义状态色固定，中性层随主题走。** 壁纸/系统强调色只能影响玻璃底色、边框、文字明暗与背景；状态的色相、含义和图标不变。如果状态需要暗底/亮底两种版本，固定其参考色相，再在 HCT 中改变 tone 与受限 chroma，并回写同一语义名的不同主题 token。不要用 wallpaper 重新推导状态色相。
3. **主题对比必须按最终合成背景验证。** HCT 的 tone 适合组织角色，但半透明玻璃的实际对比取决于玻璃后面的内容。生成后在目标 sRGB 上算 WCAG 相对亮度，对最亮/最暗/高噪声背景分别验收；形态、图标、短标签三重编码。高对比模式直接使用系统高对比色/实色，不走动态主题。HCT 的 tone 差不能直接替代最终的 WCAG 比值。
4. **低彩度和极明/极暗处要特殊处理。** 近灰种子在 HCT/OKLCH 中都缺少稳定可辨的色相；明度接近 0 或 100 时，可显示的彩度也会收缩。中性色要固定 hue 策略，不能让极小取色误差导致主题在蓝紫/绿灰之间跳变。不要宣称 MCU 输出覆盖 P3 或 HDR；第一版以 sRGB 为准。
5. **动态取色是启动/变更事件，不是每帧工作。** HCT 生成和颜色转换结果缓存；状态呼吸只插值已解析的光效参数或透明度，绝不逐帧跑取色/角色求解。
6. **跨语言只保留一份权威实现。** Web 端用官方 TypeScript 包；WPF/D2D 如果只需要有限主题，可在构建时用官方包生成带版本号的 token 快照（JSON/C# 常量），纳入许可与差异测试。只有确实需要运行时任意用户选色且构建时生成不现实时，才评估 C# 端实现；用官方库的固定测试向量核对 HCT↔sRGB↔OKLCH，避免自写 CAM16/色域映射走样。

### 2.4 当前该不该引入

**现在不把 MCU 引入 E-2 或现有 Q 页。** 现有状态只有七组左右的固定语义色，没有用户主题、浅色主题或壁纸取色需求；为了几组固定颜色引入跨语言色彩引擎，增加了许可、测试与双实现风险，用户可见收益很小。

触发重新评审的条件应是：确认要做“跟随系统强调色/用户选色的多主题”，或者同时出现浅色/深色 + 多对比度档位。到那时先立 token 契约与固定语义色规则，再选 HCT；不要先接库再决定产品要它做什么。另需注意，系统强调色不是壁纸主色，不应默认读取/上传壁纸或截图来做“Material You”式取色。

## 3. Glass Surface：从 SVG 位移到当前 WebGL 实现

### 3.1 旧版 SVG 位移映射的原理

早期示例、社区实现和旧接口资料展示的是一条“自建位移场 + SVG 滤镜”路线：

1. 用 Canvas 2D 生成一张法线/位移图：圆角矩形轮廓的内外梯度形成边缘倒角，R 通道编码横向位移，G 通道编码纵向位移，通常以中灰表示零偏移。轮廓外也是位移场的一部分，所以玻璃才会“弯折边缘后方”的画面，而不只是模糊它。
2. 用 `feImage` 把位移图送进滤镜，`feDisplacementMap` 按 `xChannelSelector`/`yChannelSelector` 的强度采样背景图，得到透镜式弯曲。`feGaussianBlur` 可作用于位移图来软化过渡，另外的模糊层负责磨砂。
3. 色散不能只靠一张灰色位移图。旧实现分别用略有差别的位移比例处理红、绿、蓝三个通道，再用 `feColorMatrix`/`feBlend` 等通道合成，做出边缘的彩色折射边。旧源码里的 `redOffset`、`greenOffset`、`blueOffset` 与三组 `feDisplacementMap` 就是这一路。
4. 背景来源决定效果边界：对可见的复制背景图层应用 SVG `filter`，或对元素使用 `backdrop-filter: url(#filter)`。后者只在当前 backdrop root 以内取背景，不能突破 WebView/浏览器去取桌面。SVG 位移、模糊、色散逐帧做在活背景上时开销高，且不同浏览器对 `backdrop-filter: url()` 的实际渲染差异需要逐版本验证，不能只看语法支持。

### 3.2 当前官方快照已经不是旧结构

截至 2026-12-27 查看的当前 [React Bits Glass Surface 注册表](https://reactbits.dev/r/GlassSurface-TS-TW.json) 与 2026-12-24～26 的提交记录显示：

- 当前 `GlassSurfaceProps` 是材质参数（如 `refraction`、`depth`、`zoom`、`dispersion`、`frost`、`saturation`、`brightness`）与 `backdrop`、`tint`、`interactive` 等交互参数；在注册表的当前 TS 版本中未找到旧文档所述的 `renderer: auto | svg | webgl` 选择器。旧资料仍可能描述更早版本，引用时必须区分快照。
- 当前实现包含完整 WebGL2 着色器：用圆角有向距离场计算法线/位移场，对一张背景纹理 `uPlate` 做带 `bendAt` 的 UV 位移；用多级模糊/半分辨率纹理（`uHalf`、`uFrosted`）叠出磨砂；`uDispersion` 分支以 7 次加权采样沿折射方向分离 R/G/B；边缘另有高光、阴影、饱和度/亮度、染色与颗粒。对应的是近似透镜渲染，不是 SVG 滤镜。
- 为获得背景纹理，它还带一套 Canvas 2D 的 DOM 栅格化：读取元素位置、文字、渐变、SVG/图片/视频、遮罩与混合，再绘到 Canvas；源码中能看到 `readPage`、`paintText`、`vectorSource`、Canvas 读回检查与多张纹理的缓存，并以 `MAX_PIXELS = 8.4e6` 限制缩放后的画布/纹理面积。这说明它更接近“把页面内容重新画一遍再做后处理”，不是一张 CSS 渐变卡片。
- `backdrop` 参数只限制可捕获/可折射的来源。当前文档说明，Chromium 之外若提供图片/视频/Canvas 才能弯曲它们；跨源图片还需要 CORS，否则无法读回。页面文字、输入框和动态视差若由组件自己重绘，还带来额外的语义、键盘与可访问性维护成本。

因此，**参考图可以作为材质目标和参数名称参考，不能作为“装上该组件”的集成方案。** 当前版本没有可供本项目零成本裁剪的轻量 SVG 路径，也不应该把整套 DOM 捕获逻辑带进常驻 HUD。旧版思路里可独立借鉴的只有：圆角倒角位移场、各通道略不同的折射比例、独立的高光/染色层；这些都可以自己用数学与着色器重写。

### 3.3 本项目应采用的分层降级

玻璃效果不是“开/关”两档，而是从真实光学到静态材质的阶梯。根据来源、平台能力和用户偏好选最高可用档，失败就退到下一档：

| 档位 | 前提与效果 | 适用位置 |
| --- | --- | --- |
| L0 真实桌面折射 | 额外取得窗口后的桌面/画面像素，用位移着色器弯曲；不是现有 backdrop API 能力，见第 6 节 | 当前不应作为交付目标 |
| L1 页内/自备纹理折射 | 背景已知（页内固定场景、自绘渐变、同一文档的 Canvas/图像），WebGL2 或 SVG 位移能在其上工作；文本不参与扭曲 | Q 页或其他演示面的可选增强；只做小面积、按需渲染 |
| L2 模糊玻璃 | CSS `backdrop-filter: blur() saturate()` 或系统 Acrylic；只有模糊、染色、描边、高光，无真实透镜位移 | Q 页默认的高质感模式；可接受时也适用于宿主提供的背景 |
| L3 合成玻璃 | 静态预渲染的渐变/噪点/边缘高光，不读取任何外部背景；可叠透明底 | 原生 E 的默认玻璃。关闭透明、远程桌面、软件渲染或省电时转 L4 |
| L4 实色表面 | 不透明底、清晰描边、无模糊与折射 | 高对比、Windows 关闭透明特效、`prefers-reduced-transparency`、上下文创建失败或任何能力不确定时 |

工程原则：

- **能力探测以真实渲染为准。** `CSS.supports()` 只能判断语法；SVG `backdrop-filter: url()`、WebGL 上下文、着色器编译、Canvas `getImageData` 是否可用、图像是否同源/可读，都要有独立探测。WebGL 还需处理 `webglcontextlost`/恢复并退回 L2/L3。
- **不要每帧生成位移图、滤镜或调用 HCT。** 位移场在尺寸/圆角变化后计算一次并按需去抖更新；背景纹理只在来源变化时刷新；磨砂预先用 mipmap/低分辨率纹理完成。呼吸只驱动独立光层，不能把整个玻璃滤镜每帧重算。
- **限制面积与复杂度。** 设固定的小表面尺寸、像素面积上限和帧率上限；不要在整页或整个显示器上跑后处理。只渲染被 clip 的玻璃矩形/圆角区域，隐藏时停止。
- **偏好是独立输入。** 浏览器的 `prefers-reduced-motion`、`prefers-contrast` 与 Windows 的透明/省电/高对比设置要合并为材质档位与动画开关；纯 Web 拿不到全部系统信号时，以保守默认或宿主传入为准。现有动效开关只暂停动画，不改变数据、离线或几何失效逻辑。
- **文字永远在玻璃之后保持清晰。** 折射只作用于背景来源；文字、图标、读数不放进被位移/模糊的纹理层。玻璃不能承担唯一的对比度保障。

### 3.4 S0 · Windows 托盘面板 A/B 规范（2026-12-31，规范已通过评审，未测项保留）

本节用于 E 托盘面板。A/B 是窗口外观方案，与任务栏覆盖路线的编号独立。P2 仍锁定。基线为 24956a5，实测范围见 [托盘日志](TRAY.md)。

| 模式 | 窗口与材质 | 约束 |
| --- | --- | --- |
| A 主视觉 | 透明分层窗口，L3 静态合成玻璃，24 DIP 圆角 | 静态渐变、颗粒和高光按主题、物理尺寸与缩放缓存，最多四项。不能读取桌面像素。 |
| B 兼容 | 不透明窗口，L4 实色，申请 DWM 圆角 | 圆角不可用时接受系统直角，仍须保留完整内容、对比度和操作能力。 |

两档共用 344×244 DIP 折叠和 344×344 DIP 展开布局。所有文字、焦点和读数独立于背景。光层不参与命中，不得改变布局。移动到其他 DPI 后重新核对窗口四边，展开时也应完全位于工作区内。

#### 对比度与材质验收

- 普通文本、状态、次要标签和读数均以 4.5:1 为最低值。非文字操作图标与焦点指示相对邻近底色的目标为 3:1，装饰高光不承载唯一语义。后者为 S0 拟定门槛，尚待单独实测。
- 使用线性化 sRGB 相对亮度，按 (亮色亮度 + 0.05) / (暗色亮度 + 0.05) 计算。透明底按文字颜色选择黑或白极端背景，并考虑局部叠色。浅深两种主题、折叠及展开、100%/150%/200% 分别记录最低值，不能取平均。低于门槛时优先增加文字底板不透明度，仍不满足则改用符合门槛的实色方案。当前没有运行时桌面取色或自动对比度检测。
- V1 的 A 档模型下限为浅色 5.28:1、深色 5.89:1。该值不涵盖所有焦点、悬停状态或用户自定义高对比配色。

#### 降级矩阵

自上而下选择材质，叠加任何停动画条件。当前实现新建面板时选择窗口类型。运行中改变系统设置的热切换仍待复验。

| 输入 | 材质 | 光效 |
| --- | --- | --- |
| 高对比 | B，系统窗口和文本色 | 关闭装饰光 |
| 关闭透明、远程会话、软件渲染、省电或无法确认电源状态 | B | 静态提示 |
| 本机支持透明且无上述限制 | A | 允许低频动效 |
| 减少动态效果、托盘暂停 | 保持当前档 | 停止动画，保留文字和数据更新 |
| 隐藏或关闭面板 | 不新增绘制工作 | 停止计时，保留宿主单条 SSE |
| 离线 | 保持当前档 | 清空光层与失效读数 |

#### 资源与退出门槛

- 含子进程的私有工作集采样峰值 ≤100 MiB。至少覆盖打开待机、展开、真实生成、收起与重开。每秒约一次，另列 WS、CPU 时间增量与线程数。声明采样间隔和未覆盖场景，不能用平均值代替峰值。
- 动态光层目标约 15 次更新/秒，思考周期 4.8 秒，流式周期 3.2 秒，完成只回落一次（1.5 秒）。隐藏或暂停稳定段光效计时及动画透明度更新增量均须为零。静态重绘单列，不据此推断系统合成帧率。
- 正常驻留只允许一条宿主 SSE。Esc、失焦与关闭按钮仅收起。面板可见时右键退出一次，核对旧 HUD 与其 conhost 均消失、旧连接释放、原图标标识查询失败。重开后验证新 PID、图标有效且连接仍为一条。daemon 独立运行。
- 评审须区分实际桌面、组件输入和未测条件。S0 规范批准与退出验证分开记录，均不能解除 P2 门禁。

## 4. 玻璃材质与状态呼吸灯的独立分层

### 4.1 四个契约

```text
只读 Data / State ───────► StateResolver ──► LightPreset ──┐
主题种子/对比度 ─────────► ColorResolver ──► ResolvedTokens ─┼─► Renderer Adapter
尺寸/DPI/圆角/比例 ──────► Geometry（P0/P1/P2 已有门禁）────┤     Web / WPF / D2D
可见性/动效偏好/省电 ────► Scheduler ───────────────────────┘
```

| 层 | 输入 | 输出 | 明确不能做的事 |
| --- | --- | --- | --- |
| 颜色解析 | 种子、主题、对比度、固定语义 token 表 | `ResolvedTokens`（OKLCH 文本 + 解析后的 sRGB） | 不读 SSE，不决定状态节奏，不每帧运行 |
| **Material（玻璃）** | 主题 token、材质档位、几何矩形、可选背景来源 | 静态材质表面/缓存纹理；L1 时的折射着色结果 | 不知道 AI 状态；不参与状态判断；不修改尺寸、边距、命中区域 |
| **Light（呼吸灯/状态光）** | `LightPreset`、解析后的颜色、动效开关、可见性、时钟 | 独立的边缘光层与可选一次性完成光；只含颜色/亮度/透明度/相位/裁切 | 不改变玻璃底图几何，不触发重新布局，不控制数据连接，不做状态推断 |
| 合成与宿主 | 几何安全区域、玻璃层、内容层、光层、命中掩码 | 屏幕上的像素与可访问性树 | 几何失效立即撤下；等待动画结束不能成为撤窗前提 |

**关键点：Material 与 Light 在同一条能力降级表上，但生命周期不同。**

- Material 跟着“主题/尺寸/DPI/背景来源/透明偏好”变化，结果是可缓存的静态底图；L3 不需要任何背景来源。
- Light 跟着“状态、可见性、动效偏好、一次性过渡”变化；状态不动时保持静态，不连续触发 `requestAnimationFrame`/重绘。
- 两者共用解析后的 token，但 Light 不能改写 Material 的折射参数、圆角或布局。这样，动效暂停、系统降级、窗口隐藏都不会影响数据订阅、状态颜色或离线处理。

### 4.2 状态语义与动效

状态判定在既有数据边界内完成：

| 来源事实 | 标签/提示 | 光效意图 | 备注 |
| --- | --- | --- | --- |
| `idle` | 待机 · 空心圆 | 低亮冷青，静止 | 默认安静 |
| `thinking` | 思考中 · 省略号 | 蓝紫，缓慢呼吸 | 可连续但限频、可暂停 |
| `streaming` | 流式输出 · 波形/短标签 | 青蓝，呼吸可见 | 不叫“执行中”，不推断工具调用 |
| `streaming` + `stalled=true` | 流式停滞 | 固定低亮度或冻结，不呼吸 | 停滞不等于异常/待审批 |
| `done` | 已完成 · 对勾 | 翠绿一次柔亮后回落到静态 | 一次性，不无限循环 |
| 断线/过期 | 离线不可用 | 清空旧光效，不呼吸，不用待机色掩盖 | 数据/离线逻辑独立于动效开关 |
| 将来有权威来源 | 执行中 / 等待审批 / 异常 | 各自固定色相 + 图标/标签 | 必须由显式字段接入；不从 tput/queue/颜色反推 |

调度器应把“是否画”与“画什么”分开：隐藏、被遮挡、L4 实色、关闭动效、`prefers-reduced-motion` 或系统省电时输出静态光帧或直接无动画帧；只有状态呼吸可见且空间经门禁确认时才推进相位。暂停只冻结 Light 的相位，不暂停 Feed、状态色更新、离线看门狗，也不停止几何失效处理。现有 Web 的同源开关和将来原生偏好是不同存储域，不能假装自动同步；如需统一，应另立显式偏好契约。

## 5. 三种实现路线评估

### 5.1 横向比较

| 路线 | 能做什么 | 主要限制 | 最适合 |
| --- | --- | --- | --- |
| **Web（Q 页/现有浏览器）** | 原生 OKLCH、CSS 混色、`backdrop-filter` 模糊、Canvas/WebGL2 页内折射；同一套代码进入 Chrome/Edge 方便 | 背景只在当前页面/backdrop root 内；不能读取透明窗口后的桌面；SVG/WebGL 能力与性能依赖浏览器、GPU、驱动和同源/CORS；复杂 WebGL 常驻带来持续绘制 | Q 正式页的页内材质；L2 默认、L1 只做可选增强 |
| **WPF + WebView2** | 复用 Web 的 HTML/CSS/JS/WebGL；WPF 保留托盘、Feed、窗口管理；支持窗口模式与视觉托管 | Edge 多进程增加内存与冷启动；普通 WebView2 是 HWND，透明背景只支持 alpha 0/255，且透明时透出的是宿主内容，不是自动见桌面；要在 WPF 元素上叠 WebView 需 CompositionControl，而它通过捕获浏览器输出来托管，存在帧率、GPU/内存、窗口隐藏重绘及 VDI/Citrix 问题；仍不能自定义折射窗口后的桌面 | 如果产品坚持“Q 页与 E 面板共享同一套复杂 Web 视觉”，做按需创建、隐藏即关闭/挂起、经过完整资源测量的原型 |
| **Direct2D / DirectComposition（原生）** | D3D/D2D 高质量合成、圆角/裁剪、缓存图元、Direct2D 位移图效果、DComp 合成；WPF 外的资源与帧控上限最高 | 开发、调试、无障碍、输入命中、部署和跨版本成本最高；Direct2D `DisplacementMap` 只能作用于它收到的输入位图，不能凭空读取 DWM 输出；CompositionEffectBrush 只接受内置效果，不能指定自定义着色器 | E 纯 WPF 达不到效果/资源目标，或 A 覆盖窗通过 P1.5/P2 门禁后独立推进；不应当作普通窗口直接获得“桌面折射”的捷径 |
| **参考基线：纯 WPF** | 当前 E-2 已采用；轻量托盘/窗口/输入/DPI；可做静态渐变材质、裁剪、独立缓存光层和 GPU 合成动画；无需额外 Web 运行时 | 没有 CSS/OKLCH 原生解析；窗口后的自定义折射和实时模糊能力有限；复杂逐帧 `Effect` 可能代价高；部分透明方式需要原型验证 | 当前 E 的默认选择：先完成静态真实数据，再增量加入合成玻璃（L3）和独立边缘光 |

### 5.2 各路线落到本项目

**Web：留在 Q 页，不充当 Windows 桌面材质层。**
Q 页现有 L2 CSS 模糊已经通过真实桌面验收；不要为了“更液态”直接把当前重型 React Bits 组件塞进去，它会把简单的状态 HUD 变成持续重绘的 DOM 栅格器。将来若增加页内 L1，应限定为一块自有背景 Canvas/渐变上的小面积着色，把文字层留在外面，并在全部目标浏览器/GPU 上验证退化。HCT 在 Web 端可用官方 TypeScript 包，但只放主题解析路径。

**WPF + WebView2：有条件备选，不是当前默认。**
它真正的价值是复用 Web 团队已经做的玻璃视觉和动效，而不是解决桌面折射。如果 E 展开面板要使用同一套 WebGL 效果，建议：

1. E-2 的静态只读面板完成后再另开原型，不动当前 E-2 交付；
2. 原生宿主继续独占 Feed、托盘、生命周期；WebView 只负责视觉，不建立第二条 SSE；
3. 面板打开时才创建环境，关闭/隐藏后 `TrySuspendAsync` 或关闭 WebView；默认使用不含重型 WebGL 的 L2 页面；
4. 统计包含 browser/renderer/GPU 子进程的总私有工作集、CPU/GPU 时间、唤醒、冷启动和电池消耗，与纯 WPF 版本同条件对比。现有 E-2 的“含子进程私有工作集目标 ≤100MiB”若被 WebView2 明显突破，就应放弃或缩小使用场景，而不是把子进程排除在预算外。

若只需让 WPF 控件盖在 Web 内容上，注意普通窗口模式与视觉托管的差异。`WebView2CompositionControl` 当前文档明确说明其通过 GraphicsCaptureSession 捕获底层浏览器进程画面，并可能出现更低帧率、DRM 内容失败；有 VDI/Citrix 整页重绘的公开问题。它适合做一次真机 spike，不适合无人验证地进入常驻托盘版。

**Direct2D/DirectComposition：资源上限最高，但应后置。**
它能把玻璃材质、边缘光、触摸/键盘命中、DPI 与任务栏几何契约放进同一个原生合成树，也可用 Direct2D 的 `DisplacementMap`、模糊、亮度/混合效果处理自备纹理。但要自己实现 UI、文本排版、输入与无障碍；一旦需要玻璃“弯折桌面”，它仍面对第 6 节的像素来源问题。建议先让纯 WPF 的 L3+Light 达到可接受效果和预算；只有当它确实不够，或将来 P2 获批、需要把任务栏附属窗做成一等合成对象时，再单独立项 D2D/DComp 原型。不要为了“技术上更底层”提前重写已经可工作的 WPF 宿主。

## 6. 真正的 Windows 桌面背景折射：可行性与边界

“折射桌面背景”必须先回答：**着色器读取哪张纹理？**

| 背景来源 | 可用机制 | 能拿到什么 | 不能做什么 |
| --- | --- | --- | --- |
| 页面自身的 DOM/Canvas/图像 | CSS `backdrop-filter`、SVG filter、Canvas/WebGL | 当前文档中位于元素后方的像素，受 backdrop root 约束 | 看不到浏览器窗口后面的桌面、任务栏或其他窗口 |
| 应用自己的视觉树 | `CompositionBackdropBrush`（标准 backdrop） | 同一合成树中位于该 visual 后面的内容 | 不是窗口外部的桌面；自定义交互还要遵守合成器限制 |
| 窗口后的桌面/其他窗口 | 原生窗口 + `CreateHostBackdropBrush`（需 Win32 `DWMWA_USE_HOSTBACKDROPBRUSH`）或系统 backdrop 材质 | 合成器可在绘制窗口前采样窗口后的区域，并叠加内置的模糊/系统材质 | 应用**不能回读像素**；是否透明/是否启用受用户设置、电源策略影响；不能用自定义着色器做任意位移/色散 |
| 任意真实桌面画面 | Windows Graphics Capture、DXGI Desktop Duplication 等屏幕/桌面捕获，再把结果作为纹理输入 | 一张持续更新的桌面/窗口纹理，可交给自研着色器 | 需要持续捕获、处理隐私/权限、受保护内容与自窗口排除；GPU/内存/功耗代价高；不是普通 backdrop API |

官方文档的硬边界：

- [`CreateHostBackdropBrush`](https://learn.microsoft.com/en-us/uwp/api/windows.ui.composition.compositor.createhostbackdropbrush)：在窗口绘制前采样窗口后的区域，且 **the app cannot read the pixel data back**；透明度可由系统设置/电源策略控制。
- [`CompositionEffectBrush`](https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.composition.compositioneffectbrush)：效果图由系统用内置着色器编译，**不能指定自定义着色器**。所以即使能对 host backdrop 做某些模糊/颜色合成，也不能把它当作通用折射管线。
- [`DWM_SYSTEMBACKDROP_TYPE`](https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/ne-dwmapi-dwm_systembackdrop_type)：公开的是固定的 Mica、Desktop Acrylic、Mica Alt 等系统材质，不是任意像素后处理；系统材质的外观会随 Windows 版本变化。
- [Windows 的 Acrylic 文档](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)：官方描述其配方是背景、模糊、排除混合、染色、噪点，并明确提示 GPU 负担、电池模式下自动关闭、关闭透明效果时变实色。它适合做系统级质感/降级，不会提供项目定义的法线位移色散。
- [WebView2 `DefaultBackgroundColor`](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2controller)：只支持全不透明或 alpha=0 的透明，后者让页面透出 **hosting app content**；半透明 RGB 不受支持。它不会把桌面像素送进 CSS/WebGL。
- [WebView2CompositionControl](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.wpf.webview2compositioncontrol)：当前文档说明它用 GraphicsCaptureSession 捕获底层浏览器进程的屏幕内容，并提示帧率和受保护内容限制。这是浏览器内容的捕获，不是让着色器读取桌面。

**结论：**

- Web、WPF + WebView2 和 DirectComposition 的公开常规能力，只能做到**页内/应用内折射**或**窗口后方的固定模糊/系统材质**。三者都无法仅靠一个透明窗口 API 获得“苹果式真实桌面液态折射”。
- 真正让窗口后的桌面/任务栏在玻璃边缘被弯曲，只有“捕获真实画面 → 作为 GPU 纹理 → 自定义位移着色器”的路线。它必然引入对背景区域的持续画面来源，即使大部分时间静止也需要更新；若捕获整个桌面，再只为一个小胶囊使用，成本与隐私暴露明显不成比例。自窗口排除（例如 `WDA_EXCLUDEFROMCAPTURE` 或捕获 API 的排除能力）还依赖 Windows 版本/捕获后端，不能用一次可捕获演示代替正式可用性。
- 因此，**不建议把“真实桌面折射”设为 A 或 E 的验收项**。更合理的是：系统 Acrylic/host backdrop 作为可选 L2 系统材质（有则增强），E/Q 默认 L3/L2 合成玻璃，L4 实色降级。若未来确实要做真实桌面折射，应单独列为受用户显式启用、受隐私与功耗评审约束的原型，不与 P2 覆盖窗批准捆绑，更不默认常驻。

## 7. CPU、GPU、内存与功耗

### 7.1 成本结构

以下是架构层级的排序，不是基准测试数值：

| 方案/状态 | CPU | GPU | 内存 | 功耗 | 主要成本来源 |
| --- | --- | --- | --- | --- | --- |
| Q Web，L2 静态模糊 | 低 | 低～中 | 随浏览器共享，增量中 | 低（静止/隐藏时） | 模糊面积与重绘频率；浏览器已常驻 |
| Q Web，当前 React Bits 式全量 WebGL/Canvas | 中～高 | 中～高 | 中～高 | 高（持续动画） | DOM 栅格化、画布读回、多张纹理/多级模糊、7-tap 色散、每帧合成 |
| 纯 WPF，L3 静态 | 低 | 低 | 低 | 低 | WPF 自身渲染与静态缓存 |
| 纯 WPF，独立边缘光呼吸 | 低 | 低～中 | 低 | 低～中 | 合成频率、光层面积；不要重新施加整个 `BlurEffect` |
| WPF + WebView2，面板打开且活跃 | 中 | 中～高 | **最高**（多进程 + 双渲染栈） | 中～高 | browser/renderer/GPU 进程、额外合成/捕获、WPF 宿主 |
| WPF + WebView2，面板隐藏但未挂起 | 低（取决于节流） | 低～中 | 仍高 | 可能高于预期 | 隐藏不等于退出；进程/缓存/定时器仍可能在 |
| Direct2D/DComp，静态缓存 | 最低 | 低 | 最低～低 | 最低 | 静态 GPU 表面与合成 |
| Direct2D/DComp，连续呼吸 | 低 | 低～中 | 低 | 低 | 展示/合成频率与 GPU 唤醒；空闲必须停帧 |

说明：

- WebView2 的官方性能文档说明每个控件会带来 browser、renderer、GPU 等多进程、增加启动与内存成本；隐藏内容可以挂起/关闭以释放资源。聚合私有工作集必须把子进程都算上，否则会系统性低估 E 的预算。
- GPU 资源不一定计入进程私有工作集。以未压缩 RGBA8 纹理为例，每 100 万像素约 4 MiB；当前 React Bits 代码以约 840 万像素作为缩放后的画布/纹理上限，一张满尺寸 RGBA8 纹理就约 33.6 MiB，多级 mip、模糊中间纹理和多个目标还会成倍增加。任务栏小胶囊只有几百乘几十像素时纹理很小，真正昂贵的是把整页/DOM/大背景捕获后反复处理。
- 纯 WPF 不是“必定省电”的保证：大范围实时 `Effect`、每帧重建画刷、持续布局或高频透明度动画仍会唤醒 GPU/重绘；要缓存玻璃底图，只让独立光层的颜色/透明度/相位变化。DWM 系统 Acrylic 自身按微软文档也是 GPU 密集，并会在省电/关闭透明时自动降级。
- 功耗主要由**持续帧率、唤醒频率、覆盖面积、合成层数、DPI 和显示刷新率**决定，而非“有没有 HCT”。HCT 若只用于主题解析，开销远小于任何每帧过滤。呼吸灯可评估低帧率（如 30 fps）或由合成器驱动；但最终以观感与实测唤醒为准，不预先写死。

### 7.2 必须怎样验收

只有测得以下分离数据，才能决定 WebView2/DComp 是否值得：

- **状态矩阵：** 托盘启动但面板隐藏／面板打开静态待机／思考呼吸／流式更新／完成的一次性脉冲结束／离线／关闭面板后。静态与隐藏状态下应证明没有连续的 UI 渲染帧（帧数不增长），不是只看 CPU 百分比。
- **指标：** 宿主及全部子进程的 Private Working Set（均值、峰值）与 Commit；CPU 时间/逻辑核占用；GPU 引擎时间与专用/共享显存；ETW 唤醒/上下文切换；展示帧与掉帧；面板首次打开延迟；连续采样期间的 UI 线程卡顿。P1.5 的 UIA 性能测试必须在相同负载下并行观察，视觉动画不能干扰几何诊断。
- **环境：** 100/150/200% DPI、亮/暗主题、透明开/关、高对比、节电模式、独显/核显、远程桌面/VDI、Explorer 重建；每种至少重复三轮，报告 p50/p95 与异常值，不把一次流畅演示当稳定结论。
- **功耗：** 受控亮度/网络/后台负载下做 10～30 分钟稳态对照，记录电池放电速率/能量估计或外部功率计，并按“纯 WPF 静态”“纯 WPF 呼吸”“WebView2 静态”“WebView2 玻璃”同条件比较。虚拟机和共享 GPU 环境的数据只能作方向参考。
- **既有硬边界：** E-2 的含子进程私有工作集目标仍为不超过 100 MiB、只读 SSE、数据约 ≤2 Hz、关闭面板不停止订阅、离线清空、退出释放全部资源；资源目标是工程验收条件，不能通过缩小统计范围“达标”。是否给视觉呼吸另设功耗阈值，应在原型测量后由用户确认。

## 8. 建议的推进顺序

1. **现在：** 完成并验收 E-2 的静态只读真实数据，不加 WebView2、不做玻璃、不做呼吸灯；Q 页保持已验收的 L2 外观，不把研究结论自动变成视觉改动。
2. **E 视觉第一步（需另行批准后）：** 在纯 WPF 中实现独立的 L3 合成玻璃与 Light 光层。先做静态/关闭动效可辨，再做 thinking/streaming 的低频呼吸、done 的一次性脉冲、stalled 的冻结与 offline 的清空；所有状态都带图标/标签。先把“隐藏零动画、只读数据不暂停、E 资源不超标”测出来。
3. **HCT 延后到动态主题立项：** 先写好 token 契约、状态色固定规则和对比测试；届时 Web 端用官方 MCU，原生端优先构建期快照。不要先引入依赖再找用途。
4. **WebView2 作为对照原型，不是当前交付路径：** 仅在“必须完全复用 Q 页 WebGL 效果”的产品选择成立时做；只面向按需出现的 E 面板，测量含全部子进程的资源成本，达不到目标就停。
5. **D2D/DComp 后置到强触发条件：** 纯 WPF 无法达到视觉/帧率/资源目标，或 A 覆盖窗通过 P1.5、每个拟支持配置至少 30 次独立人工对照、事件可靠性、稳定有空间时可显示率 ≥95% 和 P2 独立批准后，再做原生合成层。真实桌面折射若要研究，另立“严格 opt-in + 隐私/功耗评审”的独立技术探索，不纳入 P2 的必要条件。

## 9. 主要来源

- [Material Color Utilities 仓库](https://github.com/material-foundation/material-color-utilities)、[Apache-2.0 LICENSE](https://github.com/material-foundation/material-color-utilities/blob/main/LICENSE)、[色空间说明](https://github.com/material-foundation/material-color-utilities/blob/main/concepts/color_spaces.md)、[颜色术语](https://github.com/material-foundation/material-color-utilities/blob/main/concepts/color_terms.md)、[npm 0.4.0 元数据](https://registry.npmjs.org/@material/material-color-utilities/latest)
- [React Bits LICENSE](https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md)、[Glass Surface 页面](https://reactbits.dev/components/glass-surface)、[当前 TS 注册表源（2026-12-27 访问）](https://reactbits.dev/r/GlassSurface-TS-TW.json)、[提交记录](https://api.github.com/repos/DavidHDev/react-bits/commits?path=src/content/Components/GlassSurface/GlassSurface.jsx&per_page=5)、[旧版探索 issue #415](https://github.com/DavidHDev/react-bits/issues/415)
- [MDN：backdrop-filter](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter)、[MDN：oklch()](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/color_value/oklch)、[web.dev Baseline 2023 颜色支持](https://web.dev/blog/baseline2023)
- [Microsoft Learn：WebView2 性能最佳实践](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance?tabs=dotnetcsharp)、[Windowed vs. Visual hosting](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/windowed-vs-visual-hosting)、[CoreWebView2Controller.DefaultBackgroundColor](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2controller)、[WebView2CompositionControl](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.wpf.webview2compositioncontrol)
- [Microsoft Learn：CreateHostBackdropBrush](https://learn.microsoft.com/en-us/uwp/api/windows.ui.composition.compositor.createhostbackdropbrush)、[CompositionEffectBrush](https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.composition.compositioneffectbrush)、[DWM_SYSTEMBACKDROP_TYPE](https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/ne-dwmapi-dwm_systembackdrop_type)、[Acrylic material](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)、[Direct2D Displacement map effect](https://learn.microsoft.com/en-us/windows/win32/direct2d/displacement-map)、[SetWindowDisplayAffinity](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)
