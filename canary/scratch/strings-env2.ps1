$ErrorActionPreference = "Continue"
$binPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai\claude-code\bin\claude.exe"
$bytes = [System.IO.File]::ReadAllBytes($binPath)
$text = [System.Text.Encoding]::ASCII.GetString($bytes)
$pat = "APPDATA"
$idx = $text.IndexOf($pat)
$idx.ToString() | Out-File "C:\Users\isaac\.loom\canary\scratch\bin-strings-env.txt" -Encoding UTF8
$pat2 = "USERPROFILE"
$idx2 = $text.IndexOf($pat2)
$idx2.ToString() | Add-Content "C:\Users\isaac\.loom\canary\scratch\bin-strings-env.txt"
$pat3 = ".credentials"
$idx3 = $text.IndexOf($pat3)
$idx3.ToString() | Add-Content "C:\Users\isaac\.loom\canary\scratch\bin-strings-env.txt"
$pat4 = "Not logged in"
$idx4 = $text.IndexOf($pat4)
$idx4.ToString() | Add-Content "C:\Users\isaac\.loom\canary\scratch\bin-strings-env.txt"
