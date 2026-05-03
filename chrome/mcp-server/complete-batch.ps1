$TAB_ID = 451662846
$ARCHIVE_ROOT = "C:\Users\isaac\Downloads\committedcoaches-archive"
$YTDLP = "$ARCHIVE_ROOT\bin\yt-dlp.exe"

$mods = @(
  @{i=18; url="https://members.committedcoaches.com/courses/products/ecea31cf-09ba-4e56-93b8-72358d689724/categories/a6c7b678-9010-40f3-a724-e072c3766b7c/posts/fe23788a-28ce-4b7e-9b66-00b9f6250f25"; dir="drc-2-0-sales-training/welcome-start-here-how-to-hit-your-first-50000/script-overview/videos"; slug="script-overview"},
  @{i=19; url="https://members.committedcoaches.com/courses/products/ecea31cf-09ba-4e56-93b8-72358d689724/categories/81c7892a-ab5b-44d3-81ce-77bed86ef0a5/posts/f88ef998-5970-4175-9cba-07375414c6c6"; dir="drc-2-0-sales-training/welcome-start-here-how-to-hit-your-first-50000/script-1-fast-script-drc-2-0/videos"; slug="script-1-fast"},
  @{i=20; url="https://members.committedcoaches.com/courses/products/ecea31cf-09ba-4e56-93b8-72358d689724/categories/81c7892a-ab5b-44d3-81ce-77bed86ef0a5/posts/095ef115-00d4-4e00-b44b-7630f8b8d54f"; dir="drc-2-0-sales-training/welcome-start-here-how-to-hit-your-first-50000/script-2-drc-script-with-responses/videos"; slug="script-2"},
  @{i=21; url="https://members.committedcoaches.com/courses/products/ecea31cf-09ba-4e56-93b8-72358d689724/categories/a6c7b678-9010-40f3-a724-e072c3766b7c/posts/8b0f038a-18dd-48e0-8754-7c0b2f076ebe"; dir="drc-2-0-sales-training/welcome-start-here-how-to-hit-your-first-50000/enrollment-coach-complance-info-sheet/videos"; slug="enrollment-compliance"},
  @{i=22; url="https://members.committedcoaches.com/courses/products/ecea31cf-09ba-4e56-93b8-72358d689724/categories/a6c7b678-9010-40f3-a724-e072c3766b7c/posts/70bfabc4-a51e-4fb5-a4f3-ef8a57165c31"; dir="drc-2-0-sales-training/welcome-start-here-how-to-hit-your-first-50000/our-product-the-client-experience/videos"; slug="client-experience"},
  @{i=23; url="https://members.committedcoaches.com/courses/products/ecea31cf-09ba-4e56-93b8-72358d689724/categories/81c7892a-ab5b-44d3-81ce-77bed86ef0a5/posts/f88ef998-5970-4175-9cba-07375414c6c6"; dir="drc-2-0-sales-training/scripts/script-1-fast-script-drc-2-0/videos"; slug="script-1-dupe"}
)

$results = @()
$totalVideos = 0
$totalBytes = 0

foreach ($mod in $mods) {
  $outDir = "$ARCHIVE_ROOT\$($mod.dir)"
  $outFile = "$outDir\video-0.mp4"

  if (Test-Path $outFile) {
    $existing = (Get-Item $outFile).Length
    if ($existing -gt 100KB) {
      $results += "$($mod.slug): skipped (existing $([Math]::Round($existing/1MB,1))MB)"
      continue
    }
  }

  New-Item -ItemType Directory -Path $outDir -Force -ErrorAction SilentlyContinue | Out-Null

  Write-Host "Processing $($mod.slug)..."
  # NOTE: Actual loom-chrome MCP calls would go here
  # This script outputs the URLs for manual m3u8 extraction
  Write-Host "  URL: $($mod.url)"
}

Write-Host "`nGenerated command list for remaining modules 18-23"
