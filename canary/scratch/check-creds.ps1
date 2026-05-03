$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
$claudeCmd = "C:\Users\LoomCanary\.npm-canary\bin\claude.cmd"
$out = & cmd.exe /c "`"$claudeCmd`" --version" 2>&1
"version: $out" | Out-File "C:\Users\isaac\.loom\canary\scratch\test-api.txt" -Encoding UTF8

# Check the credentials file content directly
$credsPath = "$env:USERPROFILE\.claude\.credentials.json"
if (Test-Path $credsPath) {
    $c = Get-Content $credsPath -Raw | ConvertFrom-Json
    "has_claudeAiOauth: $($null -ne $c.claudeAiOauth)" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-api.txt"
    "expiresAt: $($c.claudeAiOauth.expiresAt)" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-api.txt"
    "now_ms: $([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-api.txt"
}
