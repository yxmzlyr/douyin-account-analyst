@echo off
setlocal enabledelayedexpansion
title Push AccountAnalyst to GitHub
cd /d "%~dp0.."

set "GITBIN="
for /d %%V in ("%USERPROFILE%\.workbuddy\binaries\PortableGit\versions\*") do (
  if exist "%%~fV\mingw64\bin\git.exe" set "GITBIN=%%~fV\mingw64\bin\git.exe"
)
if not defined GITBIN if exist "%ProgramFiles%\Git\cmd\git.exe" set "GITBIN=%ProgramFiles%\Git\cmd\git.exe"
if not defined GITBIN if exist "%ProgramFiles(x86)%\Git\cmd\git.exe" set "GITBIN=%ProgramFiles(x86)%\Git\cmd\git.exe"

if not defined GITBIN (
  echo [X] 没找到 git.exe
  echo     已尝试：WorkBuddy 自带 Git、Program Files\Git
  echo     请先安装 Git for Windows 后再运行本脚本。
  pause
  exit /b 1
)

for %%I in ("%GITBIN%") do set "GITDIR=%%~dpI"
set "PATH=%GITDIR%;%PATH%"

echo.
echo git  : %GITBIN%
echo 仓库 : https://github.com/yxmzlyr/douyin-account-analyst
echo.

echo [1/3] 设置远程地址
"%GITBIN%" remote remove origin >nul 2>&1
"%GITBIN%" remote add origin https://github.com/yxmzlyr/douyin-account-analyst.git
"%GITBIN%" remote -v

echo.
echo [2/3] 分支改为 main
"%GITBIN%" branch -M main

echo.
echo [3/3] 推送（马上会弹出 GitHub 登录窗口，登录你自己的账号）
"%GITBIN%" push -u origin main

if errorlevel 1 (
  echo.
  echo [X] 推送失败。常见原因：
  echo     1. 登录窗口里取消了授权 - 重新运行本脚本即可
  echo     2. 仓库已存在同名文件 - 到 GitHub 上确认仓库是空的
) else (
  echo.
  echo [OK] 推送完成：https://github.com/yxmzlyr/douyin-account-analyst
)

echo.
pause
