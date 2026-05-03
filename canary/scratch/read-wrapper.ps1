$cliWrapper = Get-Content "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\cli-wrapper.cjs" -Raw
$cliWrapper.Substring(0, 3000) | Out-File "C:\Users\isaac\.loom\canary\scratch\cli-wrapper-start.txt" -Encoding UTF8
