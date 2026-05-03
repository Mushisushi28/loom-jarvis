$searchPath = "C:\Users\LoomCanary\.npm-canary\node_modules\@anthropic-ai"
Get-ChildItem $searchPath | Select-Object Name | Out-File "C:\Users\isaac\.loom\canary\scratch\bin-inspect.txt" -Encoding UTF8
