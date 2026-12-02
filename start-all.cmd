@echo off
rem Noi/Sian: start everything (redis, notes MCP, voice, speech-to-text, main server, mascot).
rem Double-click this file after a reboot. Each server opens in its own minimized window; close a window to stop it.
rem Anything already running is left alone, so it is safe to run twice.
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
set PY=C:\Dev\CosyVoice\.venv\Scripts\python.exe
set SYS=%SystemRoot%\System32

echo [1/6] redis (Docker)
docker info >nul 2>&1
if errorlevel 1 (
  echo   Docker is not running. Starting Docker Desktop...
  start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  call :waitdocker 120
)
docker start myagent-redis >nul 2>&1 || echo   could not start myagent-redis

echo [2/6] notes MCP (55560)
call :up 55560 || start "notes-mcp" /min cmd /k "npm.cmd run mcp:notes"

echo [3/6] voice server (9880) - takes about a minute to load
call :up 9880 || start "voice" /min cmd /k "%PY% scripts\voice\cosy_server.py"

echo [4/6] speech-to-text server (9881)
call :up 9881 || start "stt" /min cmd /k "%PY% scripts\voice\stt_server.py"

echo [5/6] main server (55558)
call :waitport 55560 30
call :up 55558 || start "noi-sian" /min cmd /k "npm.cmd run start"
call :waitport 55558 90

echo [6/6] mascot
%SYS%\tasklist.exe /fi "imagename eq NoiSian.exe" | %SYS%\find.exe /i "NoiSian.exe" >nul || start "" "%~dp0apps\mascot\Build\NoiSian.exe"

echo.
echo Done. Web: http://localhost:55558/
echo (voice may need another minute before the characters speak)
%SYS%\timeout.exe /t 8 /nobreak >nul
exit /b 0

:up
%SYS%\curl.exe -s -o nul -m 2 http://127.0.0.1:%1/ && exit /b 0
exit /b 1

:waitport
set /a n=0
:wp
%SYS%\curl.exe -s -o nul -m 2 http://127.0.0.1:%1/ && exit /b 0
set /a n+=2
if %n% geq %2 exit /b 1
%SYS%\timeout.exe /t 2 /nobreak >nul
goto wp

:waitdocker
set /a m=0
:wd
docker info >nul 2>&1 && exit /b 0
set /a m+=3
if %m% geq %1 exit /b 1
%SYS%\timeout.exe /t 3 /nobreak >nul
goto wd
