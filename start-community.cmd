@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
node.exe -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" >nul 2>&1
if errorlevel 1 (
  echo 请先双击 1.安装运行环境.bat，安装或更新 Node.js 24。
  popd
  pause
  exit /b 1
)
node.exe scripts\manage.mjs start --offline --menu
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" pause
exit /b %rc%
