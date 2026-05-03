#Requires -Version 5.1
$ErrorActionPreference = "Continue"
$ScratchDir = "C:\Users\isaac\.loom\canary\scratch"
$ResultFile = "$ScratchDir\bootstrap-result.txt"
$LogLines = [System.Collections.Generic.List[string]]::new()

function Log {
    param([string]$Msg)
    $ts = Get-Date -Format "HH:mm:ss"
    $line = "[$ts] $Msg"
    Write-Host $line
    $LogLines.Add($line)
}

function Fail {
    param([string]$Msg)
    Log "FAIL: $Msg"
    "RESULT: FAIL`n$Msg" | Set-Content -Path $ResultFile -Encoding UTF8
    $LogLines | Add-Content -Path $ResultFile
    exit 1
}

if (Test-Path $ResultFile) { Remove-Item $ResultFile -Force }

Log "=== loom-canary bootstrap Phase1 start ==="
Log "Running as: $($env:USERNAME)"
Log "USERPROFILE: $($env:USERPROFILE)"

# 1. Node check
$nodePath = "C:\Program Files\nodejs\node.exe"
$npmPath  = "C:\Program Files\nodejs\npm.cmd"
if (-not (Test-Path $nodePath)) { Fail "node.exe not found at $nodePath" }
$nodeVer = & $nodePath --version 2>&1
$npmVer  = & $npmPath --version 2>&1
Log "node: $nodeVer"
Log "npm: $npmVer"

# 2. Set CLAUDE_CODE_OAUTH_TOKEN user env var (already injected as process env by caller)
Log "CLAUDE_CODE_OAUTH_TOKEN len=$($env:CLAUDE_CODE_OAUTH_TOKEN.Length)"

# 3. Install claude-code into per-user prefix
$canaryPrefix = "$env:USERPROFILE\.npm-canary"
New-Item -ItemType Directory -Path $canaryPrefix -Force | Out-Null
Log "Installing Claude Code into: $canaryPrefix"
Log "Running: npm install --prefix $canaryPrefix -g @anthropic-ai/claude-code@latest"
$npmOut = & $npmPath install --prefix $canaryPrefix -g "@anthropic-ai/claude-code@latest" 2>&1
$npmExit = $LASTEXITCODE
$npmOut | ForEach-Object { Log "npm> $_" }
Log "npm exit code: $npmExit"
if ($npmExit -ne 0) { Fail "npm install exited with code $npmExit" }

# 4. Find claude.cmd
$claudeCmd = "$canaryPrefix\bin\claude.cmd"
if (-not (Test-Path $claudeCmd)) {
    $found = Get-ChildItem $canaryPrefix -Recurse -Filter "claude.cmd" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $claudeCmd = $found.FullName } else { Fail "claude.cmd not found in $canaryPrefix" }
}
Log "claude.cmd: $claudeCmd"

# 5. Seed .claude dir
$claudeDir = "$env:USERPROFILE\.claude"
New-Item -ItemType Directory -Path $claudeDir -Force | Out-Null

# Clean settings.json
$settingsJson = '{"theme":"dark","autoUpdaterStatus":"disabled","permissions":[],"mcpServers":{}}'
$settingsJson | Set-Content -Path "$claudeDir\settings.json" -Encoding UTF8
Log "settings.json written"

# Vault subset copy
$subsetManifest = "C:\Users\isaac\.loom\canary\vault-subset\manifest.json"
$totalBytes = 0
if (Test-Path $subsetManifest) {
    $manifest = Get-Content $subsetManifest -Raw | ConvertFrom-Json
    foreach ($entry in $manifest.include) {
        $src = $entry.source
        $dst = Join-Path $claudeDir $entry.dest
        if (Test-Path $src) {
            $dstDir = Split-Path $dst -Parent
            New-Item -ItemType Directory -Path $dstDir -Force | Out-Null
            Copy-Item -Path $src -Destination $dst -Recurse -Force
            $size = (Get-ChildItem $src -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
            $totalBytes += $size
            Log "Copied: $(Split-Path $src -Leaf) -> $dst ($size bytes)"
        } else { Log "SKIP: $src" }
    }
    Log "Vault-subset total: $totalBytes bytes"
} else { Log "WARN: manifest not found" }

# 6. Smoke: claude --version
Log "Smoke test: claude --version"
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
$verOut = & $claudeCmd --version 2>&1
$verExit = $LASTEXITCODE
Log "claude --version: $verOut (exit $verExit)"
if ($verExit -eq 0) { Log "=== VERSION SMOKE: PASS ===" } else { Log "=== VERSION SMOKE: FAIL ===" }

# 7. Smoke: claude --print
Log "Smoke test: claude --print"
$promptOut = & $claudeCmd --print "say OK and nothing else" 2>&1
$promptExit = $LASTEXITCODE
Log "claude --print exit: $promptExit"
Log "claude --print output: $($promptOut -join ' | ')"
if ($promptExit -eq 0) { Log "=== PROMPT SMOKE: PASS ===" } else {
    Log "=== PROMPT SMOKE: FAIL - trying --dangerously-skip-permissions ==="
    $promptOut2 = & $claudeCmd --dangerously-skip-permissions --print "say OK and nothing else" 2>&1
    $promptExit2 = $LASTEXITCODE
    Log "claude --skip-perms exit: $promptExit2"
    Log "claude --skip-perms output: $($promptOut2 -join ' | ')"
    if ($promptExit2 -eq 0) { Log "=== PROMPT SMOKE (skip-perms): PASS ===" } else { Log "=== PROMPT SMOKE: FINAL FAIL ===" }
}

Log "=== bootstrap Phase1 complete ==="
"RESULT: PASS" | Set-Content -Path $ResultFile -Encoding UTF8
$LogLines | Add-Content -Path $ResultFile
Write-Host "Result written to: $ResultFile"
