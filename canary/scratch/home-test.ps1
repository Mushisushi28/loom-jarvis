$outFile = "C:\Users\isaac\.loom\canary\scratch\home-test.txt"
$env:PATH = "C:\Program Files\nodejs;C:\Users\LoomCanary\.npm-canary\bin;" + $env:PATH
$env:HOME = "C:\Users\LoomCanary"
"HOME set to: $($env:HOME)" | Out-File $outFile -Encoding UTF8
$claudeCmd = "C:\Users\LoomCanary\.npm-canary\claude.cmd"
$out = & $claudeCmd --print "say OK" 2>&1
"Result: $out" | Add-Content $outFile
"Exit: $LASTEXITCODE" | Add-Content $outFile
