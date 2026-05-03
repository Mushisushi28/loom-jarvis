@echo off
setlocal

echo Removing native messaging host...
del /Q "%LOCALAPPDATA%\Google\Chrome\User Data\NativeMessagingHosts\com.loom.chrome.json" 2>nul
echo [ok]

echo Removing MCP registration...
where claude >nul 2>nul
if errorlevel 1 (
  echo WARN: 'claude' CLI not on PATH. Remove manually with:
  echo   claude mcp remove loom-chrome --scope user
) else (
  call claude mcp remove loom-chrome --scope user
)

echo.
echo Loom Chrome native host + MCP removed.
echo (The unpacked extension itself remains in chrome://extensions until you remove it manually.)
endlocal
