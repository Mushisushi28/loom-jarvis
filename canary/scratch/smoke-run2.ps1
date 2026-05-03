$env:ANTHROPIC_BASE_URL = ''
$claudeCmd = 'C:\Users\LoomCanary\.npm-canary\bin\claude.cmd'
$result = & $claudeCmd --print 'say OK and nothing else' 2>&1
$exit = $LASTEXITCODE
$out = @()
$out += 'EXIT: ' + $exit
$out += 'OUTPUT: ' + ($result -join ' | ')
$out | Set-Content 'C:\Users\isaac\.loom\canary\scratch\smoke-test2.txt'
