# LoomCanary Canary Self-Restart: Next Steps

## Status (as of 2026-04-30)

- LoomCanary user account: EXISTS (SID S-1-5-21-2761842439-3072175254-1864124046-1016)
- SeBatchLogonRight: PENDING -- requires elevated terminal (see Step 1)
- Credential cache (runas /savecred): NOT YET -- requires interactive password entry (see Step 2)
- Canary clone at `.loom\canary\jarvis-clone\`: BUILT, 10/10 stub tests passing

---

## Step 1: Grant SeBatchLogonRight (needs elevated terminal, ~30 seconds)

Open an elevated PowerShell (Win+X -> Terminal Admin) and run:

```powershell
powershell -ExecutionPolicy Bypass -File "C:\Users\isaac\.loom\canary\GRANT-NOW.ps1"
```

This script:
- Exports current policy
- Preserves all existing SeBatchLogonRight grantees
- Appends LoomCanary SID
- Applies via secedit
- Verifies and prints "grant_status: applied"

---

## Step 2: Cache LoomCanary credentials for unattended launch

After Step 1 succeeds, run this ONCE (you only need to type the password once):

```cmd
runas /user:LoomCanary /savecred "cmd /c echo credential_cached"
```

- Windows will prompt: "Enter the password for LoomCanary:"
- LoomCanary was created with NO password (PasswordRequired=False), so just press Enter
- After this, all future `runas /user:LoomCanary /savecred` calls are unattended

---

## Step 3: Register the scheduled task for canary self-restart

The canary restart script is a PowerShell supervisor (not node):
  `C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.ps1`

After credentials are cached, run (elevated not required after Step 1+2):

```powershell
$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-ExecutionPolicy Bypass -File `"C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.ps1`"" `
    -WorkingDirectory "C:\Users\isaac\.loom\canary\jarvis-clone\restart\"

$trigger = New-ScheduledTaskTrigger -RepetitionInterval (New-TimeSpan -Minutes 5) -Once -At (Get-Date)

$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -RestartCount 3

Register-ScheduledTask `
    -TaskName "LoomCanaryRestart" `
    -Action $action `
    -Trigger $trigger `
    -RunLevel Highest `
    -User "LoomCanary" `
    -Settings $settings `
    -Force
```

---

## Step 4: Test the scheduled task fires correctly

```powershell
Start-ScheduledTask -TaskName "LoomCanaryRestart"
Start-Sleep -Seconds 5
Get-ScheduledTaskInfo -TaskName "LoomCanaryRestart" | Select-Object LastRunTime, LastTaskResult
```

Expected: LastTaskResult = 0 (success)

---

## Known Gaps

1. LoomCanary password is blank -- if Windows policy requires a password for batch logon,
   you may need to set one: `net user LoomCanary <password>` then re-cache with runas /savecred.

2. The canary restart script is at:
   `C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.ps1`
   Verify: `Test-Path "C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.ps1"` -> True (confirmed)

3. If secedit /configure exits non-zero, the `secedit.sdb` may be locked.
   Workaround: rename it first so secedit creates a fresh one.
   `Rename-Item "$env:windir\security\Database\secedit.sdb" "secedit.sdb.bak"`

4. Group Policy refresh may overwrite the manual grant within minutes on domain machines.
   This is a local workstation (not domain-joined) so this should not apply.

---

## Files Created by JARVIS (2026-04-30)

- `GRANT-NOW.ps1` -- elevated PowerShell to grant SeBatchLogonRight
- `sec_grant.inf` -- minimal secedit inf (backup; GRANT-NOW.ps1 builds a full one at runtime)
- `NEXT-STEPS.md` -- this file
