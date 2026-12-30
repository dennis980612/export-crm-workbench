@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 24 first. & pause & exit /b 1)
if not exist "node_modules\miniflare\package.json" (
  call npm.cmd ci
  if errorlevel 1 (pause & exit /b 1)
)
call npm.cmd run build
if errorlevel 1 (pause & exit /b 1)
echo Open http://127.0.0.1:4796/ after the startup message. Press Ctrl+C to stop.
node preview.cjs
if errorlevel 1 pause
