. "C:\Users\isaac\.loom\canvas\input\desktop-manager.ps1"

$deskName = "loom-si-final"
$desk = New-LoomDesktop -Name $deskName
$spawn = Start-OnLoomDesktop -Name $deskName -Exe "C:\Windows\System32\notepad.exe"
Write-Output "PID=$($spawn.pid)"
Start-Sleep -Milliseconds 2000

$cursorBefore = Get-DefaultCursorPos
Write-Output "Cursor before: $($cursorBefore.x),$($cursorBefore.y)"

# Run the helper directly with args array (same method execFileSync uses)
$outPath = "C:\Users\isaac\.loom\canvas\install\si-result.json"
$payload = '{"keys":["H","e","l","l","o"]}'

$helperArgs = @(
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', 'C:\Users\isaac\.loom\canvas\input\send-input-helper.ps1',
    '-Desktop', $deskName,
    '-Type', 'keyboard',
    '-Payload', $payload,
    '-OutFile', $outPath
)

$proc = Start-Process -FilePath powershell.exe -ArgumentList $helperArgs -PassThru -Wait -NoNewWindow
Write-Output "Helper ExitCode=$($proc.ExitCode)"

if (Test-Path $outPath) {
    $r = Get-Content $outPath -Raw
    Write-Output "SendInput result: $r"
    Remove-Item $outPath
} else {
    Write-Output "No output file produced"
}

$cursorAfter = Get-DefaultCursorPos
Write-Output "Cursor after: $($cursorAfter.x),$($cursorAfter.y)"
Write-Output "Cursor UNCHANGED: $($cursorBefore.x -eq $cursorAfter.x -and $cursorBefore.y -eq $cursorAfter.y)"

$destroy = Stop-LoomDesktop -Name $deskName
Write-Output "Destroy: killed=$($destroy.killed_pids)"
