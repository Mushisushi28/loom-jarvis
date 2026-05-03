$env:PATH = "C:\Program Files\nodejs;C:\Users\LoomCanary\.npm-canary\bin;" + $env:PATH
$env:USERPROFILE = "C:\Users\LoomCanary"
$env:APPDATA = "C:\Users\LoomCanary\AppData\Roaming"
Set-Location "C:\Users\LoomCanary"

# Find claude.cmd
$claudeFiles = Get-ChildItem "C:\Users\LoomCanary\.npm-canary" -Recurse -Filter "claude.cmd" -ErrorAction SilentlyContinue
"Found claude.cmd files:" | Out-File "C:\Users\isaac\.loom\canary\scratch\test-prompt.txt" -Encoding UTF8
$claudeFiles | ForEach-Object { $_.FullName | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt.txt" }

if ($claudeFiles.Count -gt 0) {
    $claudeCmd = $claudeFiles[0].FullName
    $ver = & cmd.exe /c `"$claudeCmd`" --version 2>&1
    "version: $ver" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt.txt"
    
    $out = & cmd.exe /c `"$claudeCmd`" --print "say OK and nothing else" 2>&1
    "prompt_out: $out" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt.txt"
    "exit: $LASTEXITCODE" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt.txt"
} else {
    "No claude.cmd found" | Add-Content "C:\Users\isaac\.loom\canary\scratch\test-prompt.txt"
}
