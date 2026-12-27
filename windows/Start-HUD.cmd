@echo off
setlocal
set "HUD_DLL=%~dp0LiquidHud.Windows.dll"
if not exist "%HUD_DLL%" set "HUD_DLL=%~dp0LiquidHud.Windows\bin\Release\net8.0-windows\LiquidHud.Windows.dll"
if not exist "%HUD_DLL%" (
  echo Missing LiquidHud.Windows.dll. Build Release or extract the entire package.
  pause
  exit /b 2
)
set "HUD_DOTNET=%LOCALAPPDATA%\LiquidHud\dotnet-8.0.428\dotnet.exe"
if not exist "%HUD_DOTNET%" set "HUD_DOTNET=%ProgramFiles%\dotnet\dotnet.exe"
if not exist "%HUD_DOTNET%" set "HUD_DOTNET=dotnet.exe"
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $dll=[char]34+$env:HUD_DLL+[char]34; $p=Start-Process -FilePath $env:HUD_DOTNET -ArgumentList @($dll,'--tray') -WindowStyle Hidden -PassThru; if($p.WaitForExit(1300)){exit $p.ExitCode}"
if errorlevel 1 (
  echo Failed to start HUD. Check the x64 .NET 8 Desktop Runtime and Windows Explorer.
  pause
  exit /b 1
)
