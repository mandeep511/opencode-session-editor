@echo off
setlocal
cd /d "%~dp0"

if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :error
)

call npm start -- %*
if errorlevel 1 goto :error
goto :eof

:error
echo.
echo Recast could not start. Read the message above.
pause
exit /b 1
