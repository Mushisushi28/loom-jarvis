param(
    [Parameter(Mandatory=$true)][string]$Password
)
$out = "C:\Users\isaac\.loom\canary\runas-test-result.txt"
$sec = ConvertTo-SecureString $Password -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential("LoomCanary", $sec)

try {
    $resultPath = "C:\Windows\Temp\loomcanary-iam-$([Guid]::NewGuid()).txt"
    $tmpScript = "C:\Windows\Temp\loomcanary-whoami.ps1"
    $body = "try { (whoami) | Out-File '$resultPath' -Encoding ascii -ErrorAction Stop } catch { 'WRITE_ERR: ' + `$_.Exception.Message | Out-File '$resultPath' -Encoding ascii }"
    Set-Content -LiteralPath $tmpScript -Value $body -Encoding ascii

    icacls $tmpScript /grant "LoomCanary:(R,RX)" 2>&1 | Out-Null
    icacls "C:\Windows\Temp" /grant "LoomCanary:(M)" 2>&1 | Out-Null

    Start-Process -FilePath "powershell.exe" `
        -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$tmpScript) `
        -Credential $cred `
        -WindowStyle Hidden `
        -LoadUserProfile `
        -Wait

    Start-Sleep -Seconds 1
    if (Test-Path $resultPath) {
        $iam = Get-Content $resultPath -Raw
        Set-Content -LiteralPath $out -Value ("OK: " + $iam.Trim()) -Encoding ascii
        Remove-Item $resultPath -Force -ErrorAction SilentlyContinue
    } else {
        Set-Content -LiteralPath $out -Value "FAIL: process ran but no output file at $resultPath" -Encoding ascii
    }
    Remove-Item $tmpScript -Force -ErrorAction SilentlyContinue
} catch {
    Set-Content -LiteralPath $out -Value ("ERR: " + $_.Exception.Message) -Encoding ascii
}
