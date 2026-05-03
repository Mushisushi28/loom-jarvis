$payload = '{"keys":["H","e"]}'
Write-Output "Payload: $payload"
Write-Output "Length: $($payload.Length)"

try {
    $data = $payload | ConvertFrom-Json
    Write-Output "Parsed OK: keys=$($data.keys)"
} catch {
    Write-Output "Parse error: $_"
}

# Simulate Start-Process arg passing: each arg in array should be quoted by Windows
# The issue is likely that Start-Process joins args with spaces but doesn't quote JSON braces
# Test: what does the script actually receive?

$tmpEcho = "C:\Users\isaac\.loom\canvas\install\echo-payload.ps1"
@'
param([string]$Payload)
Write-Output "Received payload: [$Payload]"
try { $d = $Payload | ConvertFrom-Json; Write-Output "Parsed: $($d.keys)" } catch { Write-Output "Error: $_" }
'@ | Set-Content $tmpEcho -Encoding UTF8

# Test 1: Pass via array
$out1 = "C:\Users\isaac\.loom\canvas\install\echo1.txt"
Start-Process powershell.exe -ArgumentList @(
    '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File', $tmpEcho,
    '-Payload', $payload
) -PassThru -Wait -NoNewWindow -RedirectStandardOutput $out1 | Out-Null
Write-Output "=== Array pass ==="
if (Test-Path $out1) { Get-Content $out1; Remove-Item $out1 }

# Test 2: Quote the JSON in the arg list
$out2 = "C:\Users\isaac\.loom\canvas\install\echo2.txt"
$quotedPayload = '"{0}"' -f $payload.Replace('"', '\"')
Start-Process powershell.exe -ArgumentList @(
    '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File', $tmpEcho,
    '-Payload', $quotedPayload
) -PassThru -Wait -NoNewWindow -RedirectStandardOutput $out2 | Out-Null
Write-Output "=== Quoted pass ==="
if (Test-Path $out2) { Get-Content $out2; Remove-Item $out2 }

Remove-Item $tmpEcho -ErrorAction SilentlyContinue
