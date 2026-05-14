@echo off
setlocal
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "ops\video\optimize-baobab-videos.ps1"
echo.
pause
