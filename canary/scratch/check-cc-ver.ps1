$ccPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code"
if (Test-Path $ccPath) {
    Get-ChildItem $ccPath -Recurse -Filter 'package.json' -ErrorAction SilentlyContinue | Select-Object -First 2 | ForEach-Object { $_.FullName } | Out-File "C:\Users\isaac\.loom\canary\scratch\cc-version.txt" -Encoding UTF8
    # Check if there is keychain usage
    $cliFiles = Get-ChildItem $ccPath -Recurse -Filter '*.js' -ErrorAction SilentlyContinue | Select-Object -First 3
    $cliFiles | ForEach-Object { $_.FullName | Add-Content "C:\Users\isaac\.loom\canary\scratch\cc-version.txt" }
    # Find main entry
    (Get-Content "$ccPath\package.json" -Raw | ConvertFrom-Json).version | Add-Content "C:\Users\isaac\.loom\canary\scratch\cc-version.txt"
} else {
    "PATH NOT FOUND: $ccPath" | Out-File "C:\Users\isaac\.loom\canary\scratch\cc-version.txt"
}

# Also check the claude.cmd to see which node script it points to
$claudeCmd = Get-Content "C:\Users\LoomCanary\.npm-canary\claude.cmd" -ErrorAction SilentlyContinue
$claudeCmd | Add-Content "C:\Users\isaac\.loom\canary\scratch\cc-version.txt"
