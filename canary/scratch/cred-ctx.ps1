$ErrorActionPreference = "Continue"
$binPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\bin\claude.exe"
$bytes = [System.IO.File]::ReadAllBytes($binPath)
$text = [System.Text.Encoding]::ASCII.GetString($bytes)

# Find context around Windows credential references
$searches = @('win32.*credential', 'credential.*win32', 'Windows.*credential', 'keychain', 'dpapi', 'DPAPI', 'wincred', 'WinCred', 'credentialFile', 'credentialsFile')
$out = @()
foreach ($pat in $searches) {
    $m = [regex]::Matches($text, ".{0,50}$pat.{0,50}")
    foreach ($match in $m | Select-Object -First 3) {
        $excerpt = $match.Value -replace "[^\x20-\x7E]", "."
        $out += "[$pat]: $excerpt"
    }
    if ($m.Count -eq 0) { $out += "[$pat]: NO MATCH" }
}
$out | Out-File "C:\Users\isaac\.loom\canary\scratch\cred-context.txt" -Encoding UTF8
