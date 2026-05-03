$credFile = "C:\Users\LoomCanary\.claude\.credentials.json"
$claudeDir = "C:\Users\LoomCanary\.claude"

# Set LoomCanary as owner of their own .claude directory
icacls $claudeDir /setowner "LoomCanary" /T /C 2>&1
# Grant full control to LoomCanary
icacls $claudeDir /grant "LoomCanary:(OI)(CI)F" /T 2>&1
# Specifically for creds file
icacls $credFile /grant "LoomCanary:F" 2>&1

$perms = (Get-Acl $credFile).Access | Where-Object { $_.IdentityReference -like "*LoomCanary*" }
"LoomCanary perms on creds: $($perms.FileSystemRights)" | Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\perms-fix-result.txt'

# Also check the .claude.json in profile root
$claudeJson = "C:\Users\LoomCanary\.claude.json"
Write-Host ".claude.json in profile: $(Test-Path $claudeJson) size=$(if(Test-Path $claudeJson){(Get-Item $claudeJson).Length}else{0})"
