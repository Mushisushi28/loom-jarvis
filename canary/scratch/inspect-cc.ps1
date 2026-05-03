$ccPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code"
$pkg = Get-Content "$ccPath\package.json" -Raw | ConvertFrom-Json
"Version: $($pkg.version)" | Out-File "C:\Users\isaac\.loom\canary\scratch\cc-inspect.txt" -Encoding UTF8
"Main: $($pkg.main)" | Add-Content "C:\Users\isaac\.loom\canary\scratch\cc-inspect.txt"
"Bin: $($pkg.bin | ConvertTo-Json)" | Add-Content "C:\Users\isaac\.loom\canary\scratch\cc-inspect.txt"
Get-ChildItem $ccPath | Select-Object Name | ForEach-Object { $_.Name | Add-Content "C:\Users\isaac\.loom\canary\scratch\cc-inspect.txt" }
