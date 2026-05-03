$ErrorActionPreference = "Continue"
$binPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\bin\claude.exe"
$bytes = [System.IO.File]::ReadAllBytes($binPath)
$text = [System.Text.Encoding]::ASCII.GetString($bytes)

# Find all APPDATA occurrences and get context
$pat = "APPDATA"
$pos = 0
$results = @()
while ($true) {
    $idx = $text.IndexOf($pat, $pos)
    if ($idx -lt 0) { break }
    $start = [Math]::Max(0, $idx - 30)
    $len = [Math]::Min(80, $text.Length - $start)
    $excerpt = $text.Substring($start, $len) -replace "[^\x20-\x7E]", "."
    $results += $excerpt
    $pos = $idx + 1
    if ($results.Count -ge 10) { break }
}
$results | Out-File "C:\Users\isaac\.loom\canary\scratch\appdata-context.txt" -Encoding UTF8

# Also find .credentials context
$pat2 = ".credentials"
$pos2 = 0
$results2 = @()
while ($true) {
    $idx = $text.IndexOf($pat2, $pos2)
    if ($idx -lt 0) { break }
    $start = [Math]::Max(0, $idx - 30)
    $len = [Math]::Min(80, $text.Length - $start)
    $excerpt = $text.Substring($start, $len) -replace "[^\x20-\x7E]", "."
    $results2 += $excerpt
    $pos2 = $idx + 1
    if ($results2.Count -ge 10) { break }
}
$results2 | Add-Content "C:\Users\isaac\.loom\canary\scratch\appdata-context.txt"
