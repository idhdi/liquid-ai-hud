# Wallpaper Engine fetch spike

目的：确认 WE 的 Web 壁纸（`file://` 原点）能不能访问本机 daemon，决定正式宿主走 WE 还是 Lively / 桌面层。

**结论：可以。** 2026-11-21 在 Wallpaper Engine 2.8.42（Steam）实测通过。

## 实测数据

来源：`reports.jsonl` 第 2 条（WE 里跑起来后，壁纸页自己回传的诊断）：

| 项 | 值 |
| --- | --- |
| 页面 href | `file:///D:/SteamLibrary/steamapps/common/wallpaper_engine/projects/myprojects/dsh-probe/index.html` |
| UA | `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36` |
| fetch `/state` | 200，3 ms |
| SSE `/events` | 首条 4 ms，2.5s 内 3 条 |
| Origin | `null`（file:// 原点），daemon 用 `Access-Control-Allow-Origin: *` 放行 |
| 特性 | `oklch ✓` `color-mix ✓` `backdrop-filter ✓` `EventSource ✓` |
| 壁纸窗口 | 2560 × 1600，dpr 1（物理像素，不吃 Windows 150% 缩放） |

壁纸层实拍：shots/desktop-wallpaper.png（本地截图）（绿色横幅就是探针页自己的判定；桌面图标叠在壁纸上是正常现象）。
Chrome `file://` 预检截图：shots/file-probe.png（本地截图）。

## 对正式实现的影响

- 宿主走 **WE Web 壁纸**，不需要 Lively 兜底。
- CEF 是 Chromium 146（≥ 111）：`oklch()` / `color-mix()` 直接用，不用降级 sRGB；`backdrop-filter` 也可用。
- 壁纸按物理分辨率、`dpr = 1` 渲染：`innerWidth/innerHeight` 就是 2560×1600，安全区按这个算。HUD / PiP 仍在浏览器侧，不受影响。
- daemon 必须显式带 CORS 头（`ACAO: *`，不要 credentials）；WE 的 `file://` 原点是 `Origin: null`。
- WE 每个屏幕会起多个 `webwallpaper64.exe`（CEF 主进程 + 子进程），页面本身只有一个实例。SSE 长连接没问题，但要保证一个壁纸实例只建一条。
- fetch / SSE 都是毫秒级，网络栈没有被 WE 的沙箱拦。

## 复现步骤

1. `node spike/daemon.mjs`（监听 `127.0.0.1:17923`）
2. 把 `spike/wallpaper/` 复制到 `...\wallpaper_engine\projects\myprojects\dsh-probe\`
3. 先启动 WE 主程序，再执行：
   `wallpaper64.exe -control openWallpaper -file "...\dsh-probe\project.json"`
4. 看 `spike/reports.jsonl` 或 `http://127.0.0.1:17923/reports`
5. 收尾：`-control closeWallpaper`，再打开原壁纸

临时改动的还原：
- 打开前备份 `wallpaper_engine\config.json`
- 关闭后恢复 `config.json`，并删除 `myprojects\dsh-probe`
- 本次已按此收尾：WE 已停、原 NIKKE 壁纸已恢复、探针工程和配置备份已删除

## 文件

```
spike/
  README.md          # 本文件
  daemon.mjs         # CORS + /state + SSE /events + /report 回传
  reports.jsonl      # 两次回传原始记录（Chrome 预检 + WE 实机）
  wallpaper/         # WE Web 探针工程
    project.json
    index.html
  tools/check.mjs    # CDP 加载任意 URL（含 file://），等 __probe 出结果并截图
  shots/
    file-probe.png          # Chrome file:// 预检
    desktop-wallpaper.png   # WE 实机壁纸层
```

## 注意

- `-control openWallpaper` 需要 WE 主程序已经在运行；先 `Start-Process wallpaper64.exe` 等几秒。
- CLI 打开会改 WE 的 `selectedwallpapers` / `recent`，测试后要还原配置快照（本次已做）。
- 探针页默认连 `127.0.0.1:17923`，换端口要改 `wallpaper/index.html` 里的默认值，或加 `?base=http://127.0.0.1:<port>`。
- 正式壁纸建议每次壁纸加载只建一条 SSE，并在 `pagehide` 时关闭；WE 切壁纸会销毁 CEF 页面，连接会自然断开。
