# Write Chrome ExtensionSettings force_install policy
# Must run as SYSTEM or Administrator

$regPath = "HKCU:\Software\Policies\Google\Chrome\ExtensionSettings"
$extId = "epldcfmkebkhdpkkmhohipdhkcgojhfa"

# Note: Running as SYSTEM, HKCU maps to HKU\.DEFAULT - not Isaac's hive
# So we need to target HKU\<SID> for Isaac's profile

# Get Isaac's SID
$sid = (New-Object System.Security.Principal.NTAccount("Isaac","isaac")).Translate([System.Security.Principal.SecurityIdentifier]).Value
$hivePath = "HKU:\$sid\Software\Policies\Google\Chrome\ExtensionSettings"

# Mount HKU if needed
if (-not (Test-Path "HKU:")) {
    New-PSDrive -Name HKU -PSProvider Registry -Root HKEY_USERS | Out-Null
}

if (-not (Test-Path $hivePath)) {
    New-Item -Path $hivePath -Force | Out-Null
}

$json = '{"installation_mode":"force_installed","update_url":"file:///C:/Users/isaac/.loom/chrome/updates.xml"}'
Set-ItemProperty -Path $hivePath -Name $extId -Value $json -Type String -Force
Write-Host "Written: $hivePath\$extId = $json"
