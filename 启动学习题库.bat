@echo off
chcp 65001 >nul
title 学习题库
cd /d "%~dp0server"
set "NODE_EXE="
where node >nul 2>nul
if %errorlevel%==0 set "NODE_EXE=node"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6\node.exe" set "NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6\node.exe"
if not defined NODE_EXE (
  echo 没有找到 Node.js，暂时启动不了。
  echo 请把这张截图发给管理员，并确认这台电脑装过 Node 22。
  pause
  exit /b 1
)
echo 正在启动《学习题库》……
echo 启动后浏览器会自动打开 http://localhost:8788
echo 做题期间请不要关闭这个黑色窗口（关掉它，网站就停了）。
echo.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:8788'"
"%NODE_EXE%" server.js
echo.
echo 服务已停止。如果上面有红色报错，请截图发给管理员。
pause
