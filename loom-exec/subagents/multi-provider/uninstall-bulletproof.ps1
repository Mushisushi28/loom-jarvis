$ErrorActionPreference = "Stop"
$taskName = "LoomProxyWatchdog"
cmd.exe /c "schtasks /Delete /TN `"$taskName`" /F" | Out-Null
