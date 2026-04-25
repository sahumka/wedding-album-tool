@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_frontend.ps1"
exit /b %errorlevel%
