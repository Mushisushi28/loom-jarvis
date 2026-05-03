icacls "C:\Users\isaac\.loom\canary\scratch" /grant "LoomCanary:(OI)(CI)M" /T
icacls "C:\Users\isaac\.loom\canary\vault-subset" /grant "LoomCanary:(OI)(CI)R" /T
icacls "C:\Users\isaac\.loom\canary\bootstrap" /grant "LoomCanary:(OI)(CI)R" /T
Write-Host "Permissions granted"
Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\perms-result.txt' -Value "DONE $(Get-Date)"
