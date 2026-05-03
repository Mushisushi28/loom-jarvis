$profile = "C:\Users\LoomCanary"
Write-Host "Profile exists: $(Test-Path $profile)"

# List all dirs and files
Get-ChildItem $profile -Force -ErrorAction SilentlyContinue | Select-Object Name, Length, LastWriteTime | Format-Table

# Check .claude specifically
$claudeDir = "$profile\.claude"
Write-Host "`n.claude exists: $(Test-Path $claudeDir)"
if (Test-Path $claudeDir) {
    Get-ChildItem $claudeDir -Force -ErrorAction SilentlyContinue | Select-Object Name, Length | Format-Table
}

# Check .npm-canary
$npmCanary = "$profile\.npm-canary"
Write-Host "`n.npm-canary exists: $(Test-Path $npmCanary)"
if (Test-Path $npmCanary) {
    Get-ChildItem "$npmCanary\bin" -ErrorAction SilentlyContinue | Select-Object Name
    Get-ChildItem "$npmCanary" -ErrorAction SilentlyContinue -Filter "claude.cmd" -Recurse | Select-Object FullName
}

Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\profile-check.txt' -Value "DONE $(Get-Date)"
