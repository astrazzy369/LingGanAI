@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "mode="
if /i "%~1"=="--check" set "mode=-CheckOnly"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File ".\scripts\windows-install.ps1" %mode%
set "rc=%errorlevel%"
popd
if not defined mode pause
exit /b %rc%
