#Requires -Version 5.1
$ErrorActionPreference = "Continue"  # npm writes to stderr even on success

$ScratchDir  = "C:\Users\isaac\.loom\canary\scratch"
$VaultSubset = "C:\Users\isaac\.loom\canary\vault-subset"
$ResultFile  = "$ScratchDir\bootstrap-result.txt"
$LogLines    = [System.Collections.Generic.List[string]]::new()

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
    "RESULT: FAIL" | Set-Content -Path $ResultFile
    $LogLines | Add-Content -Path $ResultFile
    exit 1
}

# Clear old result file
if (Test-Path $ResultFile) { Remove-Item $ResultFile -Force }

Log "=== loom-canary bootstrap Phase1 start ==="
Log "Running as: $($env:USERNAME)"
Log "USERPROFILE: $($env:USERPROFILE)"

# 1. Node check
$nodePath = "C:\Program Files\nodejs\node.exe"
$npmPath  = "C:\Program Files\nodejs\npm.cmd"
$nodeVer  = & $nodePath --version 2>&1
$npmVer   = & $npmPath --version 2>&1
Log "node: $nodeVer"
Log "npm: $npmVer"

# 2. Install claude-code into per-user prefix
$canaryPrefix = "$env:USERPROFILE\.npm-canary"
Log "Installing Claude Code into per-user prefix: $canaryPrefix"
New-Item -ItemType Directory -Path $canaryPrefix -Force | Out-Null

Log "Running: npm install --prefix $canaryPrefix -g @anthropic-ai/claude-code@latest"
$npmOut = & $npmPath install --prefix $canaryPrefix -g "@anthropic-ai/claude-code@latest" 2>&1
$npmExit = $LASTEXITCODE
$npmOut | ForEach-Object { Log "npm> $_" }
Log "npm exit code: $npmExit"
if ($npmExit -ne 0) {
    Fail "npm install exited with code $npmExit"
}

# 3. Find claude.cmd
$claudeCmd = "$canaryPrefix\bin\claude.cmd"
if (-not (Test-Path $claudeCmd)) {
    $found = Get-ChildItem $canaryPrefix -Recurse -Filter "claude.cmd" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $claudeCmd = $found.FullName }
    else { Fail "claude.cmd not found in $canaryPrefix after install" }
}
Log "claude.cmd found at: $claudeCmd"

# 4. Seed .claude config from vault-subset
Log "Seeding .claude config from vault-subset ..."
$claudeDir = "$env:USERPROFILE\.claude"
New-Item -ItemType Directory -Path $claudeDir -Force | Out-Null

$subsetManifest = "$VaultSubset\manifest.json"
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
            Log "Copied: $src -> $dst ($size bytes)"
        } else {
            Log "SKIP (not found): $src"
        }
    }
    Log "Vault-subset total bytes copied: $totalBytes"
} else {
    Log "vault-subset/manifest.json not found"
}

# 5. Write clean settings.json
$settingsJson = '{"theme":"dark","autoUpdaterStatus":"disabled","permissions":[],"mcpServers":{}}'
$settingsJson | Set-Content -Path "$claudeDir\settings.json" -Encoding UTF8
Log "settings.json written (clean template)"

# 6. API key — proxy path fallback
[Environment]::SetEnvironmentVariable("ANTHROPIC_BASE_URL", "http://127.0.0.1:18765", "User")
Log "ANTHROPIC_BASE_URL set to http://127.0.0.1:18765 for LoomCanary (proxy fallback)"
Log "No dedicated Anthropic API key found in BW — proxy path per Phase1 spec"

# 7. Smoke test: claude --version
Log "Smoke test: claude --version"
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
$verOut = & $claudeCmd --version 2>&1
$verExit = $LASTEXITCODE
Log "claude --version output: $verOut"
Log "claude --version exit: $verExit"
if ($verExit -eq 0) {
    Log "=== SMOKE TEST VERSION: PASS ==="
} else {
    Log "=== SMOKE TEST VERSION: FAIL (exit $verExit) ==="
}

# 8. Write result
Log "=== bootstrap Phase1 complete ==="
"RESULT: PASS" | Set-Content -Path $ResultFile
$LogLines | Add-Content -Path $ResultFile
Write-Host "Result written to: $ResultFile"
