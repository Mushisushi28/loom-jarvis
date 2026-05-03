$credsPath = "C:\Users\LoomCanary\.claude\.credentials.json"
if (Test-Path $credsPath) {
    $content = Get-Content $credsPath -Raw
    $content.Length.ToString() | Out-File "C:\Users\isaac\.loom\canary\scratch\lc-creds-check.txt" -Encoding UTF8
    ($content | ConvertFrom-Json | ConvertTo-Json -Depth 2) | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-creds-check.txt"
} else {
    "NOT FOUND" | Out-File "C:\Users\isaac\.loom\canary\scratch\lc-creds-check.txt"
}
