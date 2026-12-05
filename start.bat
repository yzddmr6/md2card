@echo off
setlocal
title Md2Card - Local Editor
cd /d "%~dp0"

where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 22 or newer, then try again.
  pause
  exit /b 1
)
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo npm was not found. Reinstall Node.js, then try again.
  pause
  exit /b 1
)

if not exist "node_modules\vite\bin\vite.js" (
  echo Installing dependencies for the first launch...
  call npm.cmd ci
  if errorlevel 1 (
    echo Dependency installation failed. Check the message above and your network.
    pause
    exit /b 1
  )
)

echo Starting Md2Card. Your browser will open automatically.
echo Keep this window open while using the editor. Press Ctrl+C to stop.
echo If port 4312 is busy, Vite will choose the next available port.
call npm.cmd run dev -- --host 127.0.0.1 --port 4312 --open /app/
if errorlevel 1 (
  echo Startup failed. See the message above.
  pause
  exit /b 1
)
endlocal
