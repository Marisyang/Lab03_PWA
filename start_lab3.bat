@echo off
cd /d "%~dp0"
if not exist frontend\index.html call npm run build
if errorlevel 1 exit /b %errorlevel%
start "" http://127.0.0.1:8033/app/
python server.py
pause
