$env:PATH = "C:\Program Files\nodejs;C:\Users\LoomCanary\.npm-canary\bin;" + $env:PATH
$claudeCmd = "C:\Users\LoomCanary\.npm-canary\claude.cmd"
$outFile = "C:\Users\isaac\.loom\canary\scratch\prompt-detail.txt"
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $claudeCmd
$psi.Arguments = "--print `"say OK and nothing else`""
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$psi.WorkingDirectory = "C:\Users\LoomCanary"
$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
$proc.Start() | Out-Null
$stdout = $proc.StandardOutput.ReadToEnd()
$stderr = $proc.StandardError.ReadToEnd()
$proc.WaitForExit()
"STDOUT: $stdout" | Out-File $outFile -Encoding UTF8
"STDERR: $stderr" | Add-Content $outFile
"EXIT: $($proc.ExitCode)" | Add-Content $outFile
