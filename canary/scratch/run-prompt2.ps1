$env:PATH = "C:\Program Files\nodejs;C:\Users\LoomCanary\.npm-canary\bin;" + $env:PATH
Set-Location "C:\Users\LoomCanary"
$claudeCmd = "C:\Users\LoomCanary\.npm-canary\claude.cmd"
"Using: $claudeCmd" | Out-File "C:\Users\isaac\.loom\canary\scratch\test-prompt2.txt" -Encoding UTF8
# Run version
$ver = & $claudeCmd --version 2>&1
"version: $ver" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt2.txt"
"version_exit: $LASTEXITCODE" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt2.txt"
# Run prompt using PowerShell direct invocation (not cmd.exe)
$out = & $claudeCmd --print "say OK and nothing else" 2>&1
"prompt_out: $out" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt2.txt"
"prompt_exit: $LASTEXITCODE" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt2.txt"
