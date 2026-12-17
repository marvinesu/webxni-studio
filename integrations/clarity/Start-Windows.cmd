@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js LTS version 24 or later from https://nodejs.org and then run this file again.
  pause
  exit /b 1
)
call npm ci --ignore-scripts --no-fund --no-audit
if not errorlevel 1 node review.mjs
pause
