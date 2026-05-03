$path = "C:\Users\LoomCanary\.claude\.claude.json"
if (Test-Path $path) { Get-Content $path -Raw | Out-File "C:\Users\isaac\.loom\canary\scratch\lc-claude-json.txt" -Encoding UTF8 } else { "NOT FOUND" | Out-File "C:\Users\isaac\.loom\canary\scratch\lc-claude-json.txt" }
