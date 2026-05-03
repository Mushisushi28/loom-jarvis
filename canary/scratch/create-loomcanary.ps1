$plainPw = 'Lc!9KGS3RfMxM4FHeU6vp43^'
$securePw = ConvertTo-SecureString $plainPw -AsPlainText -Force
New-LocalUser -Name 'LoomCanary' -Password $securePw -FullName 'Loom Canary Sandbox' -Description 'loom-canary sandbox -- DO NOT use for real work' -PasswordNeverExpires -UserMayNotChangePassword
Add-LocalGroupMember -Group 'Users' -Member 'LoomCanary' -ErrorAction SilentlyContinue
# Enable the account
Enable-LocalUser -Name 'LoomCanary'
# Write result
$u = Get-LocalUser -Name 'LoomCanary'
$result = "Name=$($u.Name) Enabled=$($u.Enabled)"
Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\create-user-result.txt' -Value $result
