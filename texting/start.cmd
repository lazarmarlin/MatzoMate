@echo off
rem Double-click this on Windows. It installs what is missing and starts the texting program.
setlocal
title Matzo Mate texting
cd /d "%~dp0.."

set NEW=
where node >nul 2>nul
if errorlevel 1 (
  echo Installing Node...
  winget install --exact --id OpenJS.NodeJS.LTS --source winget
  set NEW=1
)
if not "%ADB_PATH%"=="" goto haveadb
where adb >nul 2>nul
if errorlevel 1 (
  echo Installing adb...
  winget install --exact --id Google.PlatformTools --source winget
  set NEW=1
)
:haveadb
if defined NEW (
  echo.
  echo Close this window and double-click start.cmd again, so that Windows finds what was installed.
  goto end
)

node -e "const [a,b]=process.versions.node.split('.');process.exit(a*100+ +b<2218?1:0)"
if errorlevel 1 (
  echo Node is too old. Install version 22.18 or later from https://nodejs.org
  goto end
)

if not exist node_modules\zxing-wasm (
  echo Setting up. This takes a minute the first time...
  call npm install --no-fund --no-audit
  if errorlevel 1 goto end
)

if not exist texting\.env (
  copy texting\.env.example texting\.env >nul
  echo.
  echo Notepad opens the settings. Paste the Vercel secret after BYPASS_SECRET= and save.
  start "" /wait notepad texting\.env
  pause
)

:menu
echo.
echo   1  Check the phone and the app. Sends nothing.
echo   2  Practice: show replies here. Sends nothing.
echo   3  Answer real texts.
echo   4  Change the settings.
echo   5  Update this program.
echo   6  Quit
choice /c 123456 /n /m "Type a number: "
rem Kept at once, because other commands change errorlevel.
set PICK=%errorlevel%
if "%PICK%"=="1" set MODE=--check
if "%PICK%"=="2" set MODE=--dry-run
if "%PICK%"=="3" goto real
if "%PICK%"=="4" goto settings
if "%PICK%"=="5" goto update
if "%PICK%"=="6" exit /b
if "%PICK%"=="1" goto start
if "%PICK%"=="2" goto start
goto end

rem Windows reads the brackets as one piece, so replacing this file while it runs is safe.
:update
(
  curl -L --fail -o "%TEMP%\matzo-mate.zip" https://github.com/lazarmarlin/MatzoMate/archive/refs/heads/claude/project-thread-499x23.zip
  if not errorlevel 1 tar -xf "%TEMP%\matzo-mate.zip" --strip-components=1
  if not errorlevel 1 call npm install --no-fund --no-audit
  if not errorlevel 1 (
    start "" cmd /c texting\start.cmd
    exit
  )
  echo The update didn't work. Check the internet connection and try again.
  pause
  exit
)

:settings
start "" /wait notepad texting\.env
goto menu

:real
set MODE=
choice /c yn /n /m "This sends real texts to anyone who texts the phone. Start? (y/n) "
if errorlevel 2 goto menu

:start
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON texting/main.ts %MODE%
goto menu

:end
echo.
pause
