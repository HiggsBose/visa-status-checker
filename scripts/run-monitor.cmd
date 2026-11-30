@echo off
REM 常驻监控的启动包装：供 Windows 计划任务调用
cd /d "%~dp0.."
if not exist out mkdir out
set "NODE=node"
if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"
"%NODE%" src\cli.js --monitor >> out\console.log 2>&1
