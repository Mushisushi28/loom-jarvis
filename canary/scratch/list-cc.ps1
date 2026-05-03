$ccDir = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code"
Get-ChildItem $ccDir -Recurse -File | Select-Object FullName, Length | Out-File "C:\Users\isaac\.loom\canary\scratch\cc-files.txt" -Encoding UTF8
