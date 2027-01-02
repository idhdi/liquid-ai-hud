@echo off
setlocal
cd /d "%~dp0.."
set "HUD_HOST=127.0.0.1"
set "HUD_PORT=17861"
set "HUD_GPU_CMD="
echo Liquid HUD daemon on 127.0.0.1:17861. Keep this window open. Ctrl+C stops it.
node.exe server\daemon.mjs
if errorlevel 1 (
  echo Check Node.js and whether port 17861 is already in use.
  pause
  exit /b 1
)
