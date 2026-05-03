$outFile = "C:\Users\isaac\.loom\canary\scratch\env-debug.txt"
$env:PATH = "C:\Program Files\nodejs;C:\Users\LoomCanary\.npm-canary\bin;" + $env:PATH
# Check env vars that claude might use
"USERPROFILE: $($env:USERPROFILE)" | Out-File $outFile -Encoding UTF8
"LOCALAPPDATA: $($env:LOCALAPPDATA)" | Add-Content $outFile
"APPDATA: $($env:APPDATA)" | Add-Content $outFile
"HOME: $($env:HOME)" | Add-Content $outFile
"CLAUDE_CONFIG_DIR: $($env:CLAUDE_CONFIG_DIR)" | Add-Content $outFile

# Now try with CLAUDE_CONFIG_DIR set explicitly
$env:CLAUDE_CONFIG_DIR = "C:\Users\LoomCanary\.claude"
"Testing with CLAUDE_CONFIG_DIR set" | Add-Content $outFile
$claudeCmd = "C:\Users\LoomCanary\.npm-canary\claude.cmd"
$out = & $claudeCmd --print "say OK" 2>&1
"Result: $out" | Add-Content $outFile
"Exit: $LASTEXITCODE" | Add-Content $outFile
