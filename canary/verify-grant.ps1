$out = "C:\Users\isaac\.loom\canary\grant-verify.txt"
$cfg = "C:\Users\isaac\.loom\canary\sec_export_verify.inf"
Remove-Item $cfg -Force -ErrorAction SilentlyContinue
secedit /export /cfg $cfg /areas USER_RIGHTS | Out-Null
if (Test-Path $cfg) {
    $line = (Select-String -Path $cfg -Pattern "SeBatchLogonRight" | ForEach-Object { $_.Line }) -join " | "
    Set-Content -LiteralPath $out -Value ("GRANT_LINE: " + $line) -Encoding ascii
    Remove-Item $cfg -Force -ErrorAction SilentlyContinue
} else {
    Set-Content -LiteralPath $out -Value "EXPORT_FAILED" -Encoding ascii
}
