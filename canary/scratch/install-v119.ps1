$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
$canaryPrefix = "C:\Users\LoomCanary\.npm-canary"
$ScratchDir = "C:\Users\isaac\.loom\canary\scratch"

Write-Host "Installing @anthropic-ai/claude-code@2.1.119..."
$out = & "C:\Program Files\nodejs\npm.cmd" install --prefix $canaryPrefix -g "@anthropic-ai/claude-code@2.1.119" 2>&1
$exit = $LASTEXITCODE
$out | ForEach-Object { Write-Host "npm> $_" }
Write-Host "npm exit: $exit"

# Verify version
$claudeCmd = "$canaryPrefix\claude.cmd"
$ver = & $claudeCmd --version 2>&1
Write-Host "claude version after install: $ver"

# Now test --print
$promptOut = & $claudeCmd --print "say OK and nothing else" 2>&1
$promptExit = $LASTEXITCODE
Write-Host "prompt exit: $promptExit"
Write-Host "prompt out: $promptOut"

@(
    "INSTALL_EXIT: $exit"
    "VERSION: $ver"
    "PROMPT_EXIT: $promptExit"
    "PROMPT_OUT: $($promptOut -join ' | ')"
) | Set-Content -Path "$ScratchDir\smoke-test-v119.txt"
