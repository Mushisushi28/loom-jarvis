$profile = "C:\Users\LoomCanary"
$outFile = "C:\Users\isaac\.loom\canary\scratch\profile-check-out.txt"
$out = @()

$out += "Profile exists: $(Test-Path $profile)"
$items = Get-ChildItem $profile -Force -ErrorAction SilentlyContinue
$out += "Profile contents: $($items | ForEach-Object { $_.Name })"

$claudeDir = "$profile\.claude"
$out += ".claude exists: $(Test-Path $claudeDir)"
if (Test-Path $claudeDir) {
    $claudeItems = Get-ChildItem $claudeDir -Force -ErrorAction SilentlyContinue
    $out += ".claude contents: $($claudeItems | ForEach-Object { "$($_.Name)=$($_.Length)" })"
}

$npmCanary = "$profile\.npm-canary"
$out += ".npm-canary exists: $(Test-Path $npmCanary)"
if (Test-Path $npmCanary) {
    $claudeCmd = Get-ChildItem $npmCanary -Filter "claude.cmd" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    $out += "claude.cmd: $($claudeCmd.FullName)"
}

$out | Set-Content -Path $outFile
