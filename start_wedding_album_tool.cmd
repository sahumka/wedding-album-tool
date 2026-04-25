@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_wedding_album_tool.ps1"
exit /b %errorlevel%
