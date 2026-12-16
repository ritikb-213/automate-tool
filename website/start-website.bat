@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Please install Node.js 20.19 or newer from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (call npm ci || (pause & exit /b 1))
call npm run build || (pause & exit /b 1)
echo.
echo Website running at http://127.0.0.1:4400  - close this window to stop it.
start "" /min cmd /c "timeout /t 5 >nul & start http://127.0.0.1:4400"
call npx next start -p 4400 -H 127.0.0.1
pause
