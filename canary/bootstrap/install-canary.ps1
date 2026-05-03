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

# 0. Self-position to virtual canvas if rect file exists
$canvasRectPath = "C:\Users\Public\loom-canvas-rect.json"
if (Test-Path $canvasRectPath) {
    try {
        $rect = Get-Content $canvasRectPath -Raw | ConvertFrom-Json
        $cx = [int]$rect.x; $cy = [int]$rect.y; $cw = [int]$rect.width; $ch = [int]$rect.height
        Log "Canvas rect found: x=$cx y=$cy w=$cw h=$ch ($($rect.label)). Positioning window..."
        Add-Type -Name CanvasWin -Namespace Loom -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")]   public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
[DllImport("user32.dll")]   public static extern bool SetForegroundWindow(IntPtr hWnd);
'@
        $hwnd = [Loom.CanvasWin]::GetConsoleWindow()
        if ($hwnd -ne [IntPtr]::Zero) {
            [Loom.CanvasWin]::MoveWindow($hwnd, $cx, $cy, $cw, $ch, $true) | Out-Null
            [Loom.CanvasWin]::SetForegroundWindow($hwnd) | Out-Null
            Log "Window moved to virtual canvas at ($cx,$cy) size ${cw}x${ch}."
        } else {
            Log "WARN: GetConsoleWindow returned null — no console HWND (may be non-interactive)"
        }
    } catch {
        Log "WARN: Canvas self-position failed: $_"
    }
} else {
    Log "No canvas rect file at $canvasRectPath — running in default window position."
}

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

# 6. Auth — inject CLAUDE_CODE_OAUTH_TOKEN from .credentials.json
# Phase 1 strategy: read access token from vault-copied credentials file.
# The token is loaded at session launch by the launcher (start-sandbox.ps1) via env var.
# NEVER set ANTHROPIC_BASE_URL here — it breaks OAuth (learned from postmortem 2026-04-28).
$credPath = "$claudeDir\.credentials.json"
if (Test-Path $credPath) {
    try {
        $credJson = Get-Content $credPath -Raw | ConvertFrom-Json
        $accessToken = $credJson.claudeAiOauth.accessToken
        if ($accessToken) {
            $env:CLAUDE_CODE_OAUTH_TOKEN = $accessToken
            Log "CLAUDE_CODE_OAUTH_TOKEN set from .credentials.json (token len=$($accessToken.Length))"
        } else {
            Log "WARN: .credentials.json found but accessToken is empty"
        }
    } catch {
        Log "WARN: Failed to parse .credentials.json: $_"
    }
} else {
    Log "WARN: .credentials.json not found at $credPath — auth may fail"
}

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

# 8. Smoke test: claude --print prompt
Log "Smoke test: claude --print 'say OK and nothing else'"
$promptOut = & $claudeCmd --print "say OK and nothing else" 2>&1
$promptExit = $LASTEXITCODE
Log "claude --print exit: $promptExit"
Log "claude --print output: $($promptOut -join ' | ')"
if ($promptExit -eq 0) {
    Log "=== SMOKE TEST PROMPT: PASS ==="
} else {
    Log "=== SMOKE TEST PROMPT: FAIL (exit $promptExit) ==="
    Fail "Prompt smoke test failed — check CLAUDE_CODE_OAUTH_TOKEN and .credentials.json"
}

# 9. Write result
Log "=== bootstrap Phase1 complete ==="
"RESULT: PASS" | Set-Content -Path $ResultFile
$LogLines | Add-Content -Path $ResultFile
Write-Host "Result written to: $ResultFile"
