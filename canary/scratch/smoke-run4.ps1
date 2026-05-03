$token = Get-Content 'C:\Users\isaac\.loom\canary\scratch\token-tmp.txt' -Raw
$env:CLAUDE_CODE_OAUTH_TOKEN = $token.Trim()
$env:ANTHROPIC_BASE_URL = ''
$claudeCmd = 'C:\Users\LoomCanary\.npm-canary\claude.cmd'
if (-not (Test-Path $claudeCmd)) {
    'claude.cmd NOT FOUND' | Set-Content 'C:\Users\isaac\.loom\canary\scratch\smoke-test4.txt'
    exit 1
}
$result = & $claudeCmd --print 'say OK and nothing else' 2>&1
$exit = $LASTEXITCODE
$out = @()
$out += 'EXIT: ' + $exit
$out += 'OUTPUT: ' + ($result -join ' | ')
$out | Set-Content 'C:\Users\isaac\.loom\canary\scratch\smoke-test4.txt'
