# Loom Canary — VM Options Research
Generated: 2026-04-30

## Host Facts
- OS: Windows 10 Home (kernel 10.0.26100 / Win11 update channel)
- Edition: Core (Home)
- WSL2: INSTALLED and RUNNING — Ubuntu-24.04 (default, running), docker-desktop (stopped)
- VirtualMachinePlatform: ENABLED (WSL2 proves it)
- Hyper-V Manager (virtmgmt.msc): NOT present
- Windows Sandbox (WindowsSandbox.exe): NOT present

---

## Comparison Table

| Option | Hostable on Win11 Home | Install Size | Isolation Level | Claude-runnable Inside | Integration Complexity (1-5) | Notes |
|---|---|---|---|---|---|---|
| **WSL2 new distro** | YES — already enabled | ~500 MB new distro export | Kernel (own Linux kernel), PID ns, network ns (NAT via vEthernet), own filesystem | YES — claude CLI (npm/nvm install) | **2** | Best path. VirtualMachinePlatform already on. Register isolated `loom-canary-vm` distro from Ubuntu base. |
| **Windows Sandbox** | NO (Home edition) | N/A | Kernel | N/A | N/A | Containers-DisposableClientVM feature absent on Home. DISM-enable scripts exist but break on cumulative updates — not worth it. |
| **Hyper-V** | NO (Home edition) | N/A | Kernel | N/A | N/A | Not present. Same DISM caveat. |
| **VirtualBox headless** | YES | ~100 MB installer + ~1 GB Ubuntu VM | Full kernel VM, separate disk image, NAT network | YES | **4** | Works but heavyweight. Startup time ~30s. No host integration built in. Requires manual port-forward or shared folder setup to link back to JARVIS. |
| **Multipass (Canonical)** | PARTIAL | ~50 MB + VM | Kernel (uses VirtualBox or Hyper-V backend) | YES | **3** | On Home with no Hyper-V, falls back to VirtualBox backend — installs VirtualBox automatically. Adds abstraction over VirtualBox without major benefit. |
| **QEMU/MSYS2** | YES (painful) | ~200 MB MSYS2 + QEMU | Kernel | YES | **5** | CLI-only, no polish, slow emulation if no KVM acceleration on Windows. Not recommended. |
| **VMware Workstation Pro** | YES | ~700 MB installer | Full kernel VM | YES | **3** | Paid (now free for personal use as of 2024). Mature but overkill for canary. |

---

## Isolation Caveats — WSL2 Honest Assessment

WSL2 gives kernel isolation but NOT hermetic isolation:
- Host can read WSL filesystem via `\\wsl$\loom-canary-vm\...` by default
- WSL can reach host over gateway IP and `localhost` forwarding (configurable via `.wslconfig`)
- A misbehaving root process inside WSL cannot write to host NTFS outside mount points, but can exfiltrate data over network and can hammer host CPU/RAM (shared hypervisor)
- Stronger than "different Windows user" (current LoomCanary approach) because: separate kernel, separate PID namespace, own mount namespace, own network interface
- Weaker than VirtualBox: VirtualBox NAT-only mode with no shared folders is more hermetic

For the canary use case (running an experimental claude build, testing hooks/MCP without risk to JARVIS), WSL2 isolation is sufficient. The threat model is accidental file writes and port conflicts, not adversarial escape.

To harden WSL2 further:
- `.wslconfig`: `localhostForwarding=false`, `guiApplications=false`
- `wsl.conf` inside distro: `automount.enabled=false` (disables /mnt/c mount)
- Run canary user as non-root inside distro

---

## Top 2 Recommendations

### #1 — WSL2 dedicated distro `loom-canary-vm` (RECOMMENDED)
**Why:** VirtualMachinePlatform already enabled, Ubuntu-24.04 already familiar, zero new software install, claude CLI runs fine on Linux, integrates with existing canary state.json + manifest via `vm_mode: wsl2` field, launch time ~2s vs ~30s VirtualBox.

**Next steps:**
1. Export Ubuntu-24.04 as base, import as `loom-canary-vm`:
   ```
   wsl --export Ubuntu-24.04 C:\Temp\ubuntu-base.tar
   wsl --import loom-canary-vm C:\Users\isaac\.loom\canary\wsl-root C:\Temp\ubuntu-base.tar --version 2
   ```
2. Create isolated user inside distro, disable /mnt/c automount in wsl.conf
3. Install nvm + node + claude CLI inside the distro natively
4. Wire `start-vm-sandbox.ps1` to spawn `wsl -d loom-canary-vm` instead of LoomCanary user
5. Update manifest `primitive` to `wsl2-distro`, add `vm_mode: wsl2`

### #2 — VirtualBox headless Ubuntu (FALLBACK)
**Why:** Stronger isolation (NAT-only, no host filesystem mount by default), but requires 100 MB install + VM provisioning time, ~30s cold start, and more manual wiring for file/secret sharing. Use if WSL2 shared-memory CPU attack surface becomes a concern.

**Not recommended for immediate implementation** — setup complexity 4/5 vs WSL2's 2/5.

---

## WSL2 Concrete Install Plan

### Step 1 — Register isolated distro (one-time, ~5 min)
```powershell
# Export existing Ubuntu-24.04 as base (only if not done before)
wsl --export Ubuntu-24.04 C:\Temp\ubuntu-base.tar

# Import as isolated loom-canary-vm
New-Item -ItemType Directory -Force -Path "C:\Users\isaac\.loom\canary\wsl-root"
wsl --import loom-canary-vm "C:\Users\isaac\.loom\canary\wsl-root" C:\Temp\ubuntu-base.tar --version 2

# Verify
wsl -l -v
```

### Step 2 — Harden the distro (inside WSL)
```bash
# Create canary user
wsl -d loom-canary-vm -- bash -c "useradd -m -s /bin/bash canary"

# Disable /mnt/c automount to prevent host filesystem access
wsl -d loom-canary-vm -- bash -c "cat > /etc/wsl.conf << 'EOF'
[automount]
enabled = false
[user]
default = canary
EOF"

# Terminate to reload wsl.conf
wsl --terminate loom-canary-vm
```

### Step 3 — Install claude CLI natively (inside distro)
```bash
wsl -d loom-canary-vm -- bash -c "
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
  npm install -g @anthropic-ai/claude-code
"
```

### Step 4 — Launch via start-vm-sandbox.ps1
See launcher script at: `C:\Users\isaac\.loom\canary\launcher\start-vm-sandbox.ps1`

### Step 5 — Mount vault-subset read-only (optional)
If canary needs access to a vault subset, use WSL2 `[mount]` config or explicit bind mount — NOT the automatic /mnt/c. Pass secrets via env vars or a dedicated subset directory exported into the distro on launch.

---

## Files Changed / Created
- `C:\Users\isaac\.loom\canary\vm-options.md` — this document
- `C:\Users\isaac\.loom\canary\launcher\start-vm-sandbox.ps1` — new WSL2 launcher
- `C:\Users\isaac\.loom\canary\manifest-fragment.json` — updated with `vm_mode: wsl2`
- Backups: `manifest-fragment.json.bak-pre-vm-mode-2026-04-30`, `state/state.json.bak-pre-vm-mode-2026-04-30`
