param([string]$NewPassword)
if (-not $NewPassword) {
    Write-Output "ERR: no password given"
    exit 1
}
$out = "C:\Users\isaac\.loom\canary\setpw-result.txt"
try {
    $sec = ConvertTo-SecureString $NewPassword -AsPlainText -Force
    Set-LocalUser -Name "LoomCanary" -Password $sec -ErrorAction Stop
    Set-Content -LiteralPath $out -Value "OK: password set" -Encoding ascii
} catch {
    Set-Content -LiteralPath $out -Value ("ERR: " + $_.Exception.Message) -Encoding ascii
    exit 1
}
