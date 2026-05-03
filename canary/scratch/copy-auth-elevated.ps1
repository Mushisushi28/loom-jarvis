# Copy all needed auth files
$files = @(".credentials.json", ".claude.json")
foreach ($f in $files) {
    $src = "C:\Users\isaac\.claude\$f"
    $dst = "C:\Users\LoomCanary\.claude\$f"
    $content = Get-Content $src -Raw -ErrorAction SilentlyContinue
    if ($content) {
        $content | Set-Content -Path $dst -Encoding UTF8 -NoNewline
        $sz = (Get-Item $dst).Length
        Write-Host "Copied $f : $sz bytes"
    } else {
        Write-Host "SKIP $f : source empty or unreadable"
    }
}
Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\auth-copy-result.txt' -Value "DONE $(Get-Date)"
