. "C:\Users\isaac\.loom\canvas\input\desktop-manager.ps1"

$deskName = "loom-si-final2"
$desk = New-LoomDesktop -Name $deskName
$spawn = Start-OnLoomDesktop -Name $deskName -Exe "C:\Windows\System32\notepad.exe"
Write-Output "Notepad PID=$($spawn.pid)"
Start-Sleep -Milliseconds 2000

$cursorBefore = Get-DefaultCursorPos
Write-Output "Cursor before: $($cursorBefore.x),$($cursorBefore.y)"

# Write payload to file (avoids CLI quoting issues)
$payloadPath = "C:\Users\isaac\.loom\canvas\install\test-payload-final.json"
$outPath = "C:\Users\isaac\.loom\canvas\install\test-si-result.json"
'{"keys":["H","e","l","l","o"," ","L","o","o","m"]}' | Set-Content $payloadPath -Encoding UTF8

# Run helper with -PayloadFile
$helperArgs = @(
    '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File', 'C:\Users\isaac\.loom\canvas\input\send-input-helper.ps1',
    '-Desktop', $deskName,
    '-Type', 'keyboard',
    '-PayloadFile', $payloadPath,
    '-OutFile', $outPath
)
$proc = Start-Process powershell.exe -ArgumentList $helperArgs -PassThru -Wait -NoNewWindow
Write-Output "Helper exit=$($proc.ExitCode)"

if (Test-Path $outPath) {
    $r = Get-Content $outPath -Raw
    Write-Output "SendInput result: $r"
    Remove-Item $outPath
} else {
    Write-Output "No output file"
}

$cursorAfter = Get-DefaultCursorPos
Write-Output "Cursor after: $($cursorAfter.x),$($cursorAfter.y)"
Write-Output "Cursor UNCHANGED: $($cursorBefore.x -eq $cursorAfter.x -and $cursorBefore.y -eq $cursorAfter.y)"

$destroy = Stop-LoomDesktop -Name $deskName
Write-Output "Destroy: status=$($destroy.status) killed=$($destroy.killed_pids)"
Remove-Item $payloadPath -ErrorAction SilentlyContinue
