$installCjs = Get-Content "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\install.cjs" -Raw
$installCjs.Substring(0, 4000) | Out-File "C:\Users\isaac\.loom\canary\scratch\install-cjs.txt" -Encoding UTF8
