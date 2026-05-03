$outFile = "C:\Users\isaac\.loom\canary\scratch\no-proxy-test.txt"
$env:PATH = "C:\Program Files\nodejs;C:\Users\LoomCanary\.npm-canary\bin;" + $env:PATH
# Check what ANTHROPIC_BASE_URL is set to
$baseUrl = [System.Environment]::GetEnvironmentVariable("ANTHROPIC_BASE_URL", "User")
"User ANTHROPIC_BASE_URL: $baseUrl" | Out-File $outFile -Encoding UTF8
$baseUrl2 = $env:ANTHROPIC_BASE_URL
"Process ANTHROPIC_BASE_URL: $baseUrl2" | Add-Content $outFile

# Clear it for this test
$env:ANTHROPIC_BASE_URL = ""
[System.Environment]::SetEnvironmentVariable("ANTHROPIC_BASE_URL", "", "User")
"Cleared ANTHROPIC_BASE_URL" | Add-Content $outFile

$claudeCmd = "C:\Users\LoomCanary\.npm-canary\claude.cmd"
$out = & $claudeCmd --print "say OK" 2>&1
"Result: $out" | Add-Content $outFile
"Exit: $LASTEXITCODE" | Add-Content $outFile
