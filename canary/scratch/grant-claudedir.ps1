# Create .claude dir in LoomCanary profile
New-Item -ItemType Directory -Path "C:\Users\LoomCanary\.claude" -Force | Out-Null
# Grant isaac access to write there
icacls "C:\Users\LoomCanary\.claude" /grant "isaac:(OI)(CI)F" /T
Write-Host "Granted isaac full control of LoomCanary\.claude"
Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\grant-claude-dir.txt' -Value "DONE $(Get-Date)"
