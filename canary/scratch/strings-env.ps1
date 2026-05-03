$binPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\bin\claude.exe"
$bytes = [System.IO.File]::ReadAllBytes($binPath)
$text = [System.Text.Encoding]::ASCII.GetString($bytes)
# Search for APPDATA, USERPROFILE, credentials references
$patterns = @('APPDATA', 'USERPROFILE', 'credential', 'Credential', '.credentials', 'configDir', 'config_dir', 'CONFIG_DIR', 'CLAUDE_CONFIG', 'CLAUDE_HOME', 'os.homedir', 'homedir', '.claude')
foreach ($pat in $patterns) {
    $idx = $text.IndexOf($pat)
    if ($idx -ge 0) {
        $start = [Math]::Max(0, $idx - 20)
        $len = [Math]::Min(100, $text.Length - $start)
        $excerpt = $text.Substring($start, $len) -replace '[^\x20-\x7E]', '.'
        "$pat found at $idx: $excerpt" | Add-Content "C:\Users\isaac\.loom\canary\scratch\bin-strings-env.txt"
    } else {
        "$pat: NOT FOUND" | Add-Content "C:\Users\isaac\.loom\canary\scratch\bin-strings-env.txt"
    }
}
