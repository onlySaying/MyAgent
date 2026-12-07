@echo off
setlocal
cd /d "%~dp0"
node "restart-local.cjs" %*
if errorlevel 1 pause
