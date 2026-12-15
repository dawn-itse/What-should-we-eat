@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0shut-down.ps1"
set "scriptExit=%errorlevel%"
pause
exit /b %scriptExit%
