@echo off
setlocal enabledelayedexpansion

echo ===============================================
echo  Loom Chrome - install
echo ===============================================
echo.

REM 1. Register the native messaging host.
set "NMH_DIR=%LOCALAPPDATA%\Google\Chrome\User Data\NativeMessagingHosts"
if not exist "%NMH_DIR%" (
  echo Creating %NMH_DIR%
  mkdir "%NMH_DIR%"
)

set "NMH_TARGET=%NMH_DIR%\com.loom.chrome.json"
copy /Y "C:\Users\isaac\.loom\chrome\native-host\com.loom.chrome.json" "%NMH_TARGET%" >nul
if errorlevel 1 (
  echo ERROR: failed to copy native messaging host JSON
  exit /b 1
)
echo [ok] Registered native messaging host: %NMH_TARGET%

REM 2. Register the MCP with claude.
echo.
echo Registering loom-chrome MCP with claude...
where claude >nul 2>nul
if errorlevel 1 (
  echo WARN: 'claude' CLI not found on PATH. Skipping 'claude mcp add'.
  echo       Add manually:
  echo       claude mcp add loom-chrome --scope user "C:/Users/isaac/.loom/chrome/mcp-server/start.cmd"
) else (
  call claude mcp add loom-chrome --scope user "C:/Users/isaac/.loom/chrome/mcp-server/start.cmd"
  if errorlevel 1 (
    echo NOTE: 'claude mcp add' returned non-zero. It may already be registered. Run 'claude mcp list' to verify.
  ) else (
    echo [ok] MCP registered.
  )
)

REM 3. Final instructions.
echo.
echo ===============================================
echo  NEXT STEPS - manual
echo ===============================================
echo.
echo  1. Open Chrome (the profile you want to control).
echo  2. Go to: chrome://extensions/
echo  3. Toggle "Developer mode" (top-right).
echo  4. Click "Load unpacked".
echo  5. Select: C:\Users\isaac\.loom\chrome\extension
echo  6. Repeat steps 1-5 for any other Chrome profile.
echo.
echo  Verify with:
echo    claude mcp list
echo.
echo  Logs:
echo    C:\Users\isaac\.loom\chrome\logs\
echo.
endlocal
