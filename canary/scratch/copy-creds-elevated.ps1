$content = Get-Content "C:\Users\isaac\.claude\.credentials.json" -Raw
$destPath = "C:\Users\LoomCanary\.claude\.credentials.json"
Remove-Item $destPath -Force -ErrorAction SilentlyContinue
$content | Set-Content -Path $destPath -Encoding UTF8 -NoNewline
$size = (Get-Item $destPath -ErrorAction SilentlyContinue).Length
"RESULT: size=$size path=$destPath" | Set-Content -Path "C:\Users\isaac\.loom\canary\scratch\creds-copy-result.txt"
Write-Host "Copied credentials: $size bytes"
