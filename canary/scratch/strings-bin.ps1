$binPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\bin\claude.exe"
$bytes = [System.IO.File]::ReadAllBytes($binPath)
$text = [System.Text.Encoding]::ASCII.GetString($bytes)
# Search for config-related strings
$matches = [regex]::Matches($text, "[a-zA-Z0-9_./-]{10,50}\.claude[a-zA-Z0-9_./-]{0,30}")
$unique = $matches.Value | Sort-Object -Unique
$unique | Out-File "C:\Users\isaac\.loom\canary\scratch\bin-strings-claude.txt" -Encoding UTF8
