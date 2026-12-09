@echo off
setlocal
cd /d "%~dp0"
title BlockForge

echo.
echo   BlockForge
echo   ----------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js is not installed, or this window was opened
  echo   before you installed it.
  echo.
  echo   Install the LTS build from https://nodejs.org
  echo   then close this window and run start.bat again.
  echo.
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%a in ('node -p "process.versions.node"') do set MAJOR=%%a
for /f "tokens=2 delims=." %%a in ('node -p "process.versions.node"') do set MINOR=%%a

if %MAJOR% LSS 22 goto oldnode
if %MAJOR% EQU 22 if %MINOR% LSS 5 goto oldnode
goto nodeok

:oldnode
node -v
echo.
echo   This version is too old. BlockForge needs Node 22.5 or newer
echo   because it uses Node's built-in SQLite database.
echo.
echo   Install the current LTS from https://nodejs.org
echo   then close this window and run start.bat again.
echo.
pause
exit /b 1

:nodeok
if not exist "node_modules" (
  echo   Installing dependencies...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo   Install failed. You need an internet connection for this step.
    pause
    exit /b 1
  )
)

if not exist "data\blockforge.db" (
  echo   Preparing the demo data...
  call node src\seed.js
)

echo.
echo   Starting. Keep this window open - closing it stops the site.
echo   Press Ctrl+C to stop.
echo.
node server.js

echo.
echo   Server stopped.
pause
