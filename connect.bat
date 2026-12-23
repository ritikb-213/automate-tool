@echo off
cd /d "%~dp0"
title TaskFixer - connect a sign-in
where node >nul 2>nul || (echo Install Node.js 22.12 or newer from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules\playwright call npm install --no-fund --no-audit
node tools\connect.mjs
pause
