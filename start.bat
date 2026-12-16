@echo off
cd /d "%~dp0"
title TaskFixer - keep this window open
where node >nul 2>nul || (echo Install Node.js 22.12 or newer from https://nodejs.org and run this again. & pause & exit /b 1)
echo Getting TaskFixer ready. The first time takes a few minutes...
call npm install --no-fund --no-audit || goto :fail
call npx playwright install chromium || goto :fail
call npm run build || goto :fail
if not exist .env copy .env.example .env >nul
where claude >nul 2>nul || (echo. & echo Claude Code is not installed yet. TaskFixer will show you the one line to install it under Settings.)
echo.
echo TaskFixer is opening in your web browser. Close this window to stop it.
node server/index.js --open
pause
exit /b
:fail
echo Setup failed. Copy the messages above and send them to Claude.
pause
