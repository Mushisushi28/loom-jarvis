$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
$claudeCmd = "C:\Users\LoomCanary\.npm-canary\claude.cmd"
$ScratchDir = "C:\Users\isaac\.loom\canary\scratch"

Write-Host "Running as: $($env:USERNAME)"
Write-Host "USERPROFILE: $($env:USERPROFILE)"

# Check what files exist
Write-Host ".claude dir contents:"
Get-ChildItem "$env:USERPROFILE\.claude" -Force -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "  $($_.Name) ($($_.Length) bytes)"
}

# Check credentials file is readable
$credPath = "$env:USERPROFILE\.claude\.credentials.json"
Write-Host "creds readable: $(Test-Path $credPath)"
if (Test-Path $credPath) {
    $creds = Get-Content $credPath -Raw -ErrorAction SilentlyContinue
    Write-Host "creds length: $($creds.Length)"
    # Show structure keys only
    try {
        $parsed = $creds | ConvertFrom-Json
        Write-Host "creds keys: $($parsed.PSObject.Properties.Name)"
    } catch {
        Write-Host "creds parse error: $_"
    }
}

# Version
$verOut = & $claudeCmd --version 2>&1
Write-Host "version: $verOut"

# Try with explicit output format
$env:TERM = "dumb"
$promptOut = & $claudeCmd --print "say OK" 2>&1
$promptExit = $LASTEXITCODE
Write-Host "prompt exit: $promptExit"
Write-Host "prompt out: $promptOut"

@(
    "USERNAME=$($env:USERNAME)"
    "creds_exists=$(Test-Path $credPath)"
    "VERSION: $verOut (exit 0)"
    "PROMPT_EXIT: $promptExit"
    "PROMPT_OUT: $($promptOut -join ' | ')"
) | Set-Content -Path "$ScratchDir\smoke-test-result.txt"
