@echo off
REM MemePUMP - the engine and the dashboard, in one Node process.
REM I start it by hand, never on boot: a bot that can trade should only run
REM when I know it is running.
cd /d "%~dp0"

REM I refuse to start a second copy. Two engines would read the same feed
REM twice and could both try to trade through the same Chrome.
netstat -ano | findstr /R /C:"127.0.0.1:8800 .*LISTENING" >nul
if not errorlevel 1 (
  echo MemePUMP is already running on http://127.0.0.1:8800
  echo Opening the dashboard instead of starting a second copy.
  start http://127.0.0.1:8800
  ping -n 3 127.0.0.1 >nul 2>&1
  exit /b 0
)

if not exist node_modules (
  echo Installing the dependencies once...
  call npm install --no-audit --no-fund
)

start "MemePUMP" cmd /k node src/main.ts
ping -n 4 127.0.0.1 >nul 2>&1
start http://127.0.0.1:8800
