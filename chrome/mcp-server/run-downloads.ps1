$ErrorActionPreference = 'Stop'

$ARCHIVE_ROOT = 'C:\Users\isaac\Downloads\committedcoaches-archive'
$YTDLP = "$ARCHIVE_ROOT\bin\yt-dlp.exe"
$TAB_ID = 451662846

$modules = Get-Content "$ARCHIVE_ROOT\modules-to-scrape.json" | ConvertFrom-Json
$batch = $modules[16..23]

$results = @()
$totalVideos = 0
$totalBytes = 0

function Invoke-LoomNavigate($url) {
    Write-Host "Navigate: $url"
}

function Invoke-LoomJsExec($code) {
    Write-Host "JsExec: $($code.Substring(0, [Math]::Min(50, $code.Length)))"
    return @()
}

foreach ($mod in $batch) {
    $outputDir = "$ARCHIVE_ROOT\$($mod.videoDir)"

    # Skip if already downloaded
    if (Test-Path $outputDir) {
        $largeFiles = Get-ChildItem $outputDir -File | Where-Object { $_.Length -gt 100KB }
        if ($largeFiles.Count -gt 0) {
            $results += "$($mod.slug): skipped ($($largeFiles.Count) existing)"
            continue
        }
    }

    # Ensure directory
    if (-not (Test-Path $outputDir)) {
        New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    }

    # Navigate
    Invoke-LoomNavigate $mod.url
    Start-Sleep -Seconds 8

    # Clear timings
    Invoke-LoomJsExec 'performance.clearResourceTimings()'

    # Play video
    Invoke-LoomJsExec @'
const playBtn = document.querySelector('button[aria-label*="play"], video');
if (playBtn) playBtn.click();
'@

    Start-Sleep -Seconds 8

    # Extract m3u8s (mock - returns empty)
    $m3u8s = Invoke-LoomJsExec @'
performance.getEntriesByType('resource')
  .filter(e => e.name.includes('.m3u8'))
  .map(e => e.name)
'@

    if (-not $m3u8s -or $m3u8s.Count -eq 0) {
        $results += "$($mod.slug): no videos found"
        continue
    }

    # Download
    $modBytes = 0
    for ($i = 0; $i -lt $m3u8s.Count; $i++) {
        $outFile = "$outputDir\video-$i.mp4"
        try {
            Start-Process -FilePath $YTDLP -ArgumentList "-o", $outFile, $m3u8s[$i] -WindowStyle Hidden -Wait
            if (Test-Path $outFile) {
                $bytes = (Get-Item $outFile).Length
                $modBytes += $bytes
                $totalVideos++
            }
        } catch {
            $results += "$($mod.slug): video $i failed"
        }
    }

    $totalBytes += $modBytes
    $results += "$($mod.slug): $($m3u8s.Count) videos, $([Math]::Round($modBytes / 1MB, 1))MB"
}

Write-Host "`n=== FINAL REPORT ==="
$results | ForEach-Object { Write-Host $_ }
Write-Host "Total: $totalVideos videos, $([Math]::Round($totalBytes / 1MB, 1))MB"
