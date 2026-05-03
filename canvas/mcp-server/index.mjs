/**
 * loom-canvas MCP server — virtual monitor + per-agent isolated input
 *
 * Phase 1 (current): scaffold-mock
 *   - loom__canvas__list        works now (real display query via PowerShell)
 *   - loom__canvas__create      mock-only (writes config; needs VDD driver installed)
 *   - loom__canvas__attach      works now (MoveWindow via PowerShell PInvoke)
 *   - loom__canvas__screenshot  works now (per-display capture)
 *   - loom__canvas__list_windows_on  works now (EnumWindows + MonitorFromWindow)
 *   - loom__canvas__spectate_url     stub
 *   - loom__input__send_click   works now (PostMessage WM_LBUTTONDOWN to HWND)
 *   - loom__input__send_key     works now (PostMessage WM_KEYDOWN to HWND)
 *   - loom__input__type         works now (PostMessage WM_CHAR series to HWND)
 *
 * Phase 2 (after VDD install): create/destroy become functional.
 *
 * Win32 strategy: all native calls go through PowerShell Add-Type PInvoke shims.
 * No ffi-napi / koffi required — keeps install to zero native deps.
 *
 * State file: C:/Users/isaac/.loom/canvas/state.json
 *   { "active_canvas": 0, "agent_contexts": { "<agent_id>": { "canvas_id": 0, "hwnd": null } } }
 */

import { createServer } from 'node:net';
import { execSync, execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CANVAS_DIR = join(__dirname, '..');
const STATE_FILE = join(CANVAS_DIR, 'state.json');
const VDD_CONFIG = 'C:\\IddSampleDriver\\option.txt';
const VDD_SETTINGS_XML = 'C:\\VirtualDisplayDriver\\vdd_settings.xml';
const VDD_DEVICE_ID = 'ROOT\\MTTVDD\\0000';
const VDD_CREATE_SCRIPT = 'C:\\Users\\isaac\\.loom\\canvas\\install\\create-device.ps1';
const VDD_INF = 'C:\\Windows\\INF\\oem347.inf';

// ---------- Desktop Keeper subprocess ----------
// Holds Win32 Desktop handles alive for the lifetime of the MCP server.
// Without a long-running keeper, desktop handles are dropped when PS subprocesses exit,
// causing the OS to destroy the desktop before subsequent tool calls can use it.

const KEEPER_SCRIPT = 'C:\\Users\\isaac\\.loom\\canvas\\input\\desktop-keeper.ps1';

let keeperProc = null;           // child_process.ChildProcess
let keeperReady = false;
let keeperIdCounter = 1;
const keeperPending = new Map(); // id -> { resolve, reject }

function startKeeper() {
  if (keeperProc && !keeperProc.killed) return; // already running

  keeperProc = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', KEEPER_SCRIPT
  ], { stdio: ['pipe', 'pipe', 'pipe'] });

  const rl = createInterface({ input: keeperProc.stdout });

  rl.on('line', (line) => {
    line = line.trim();
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }

    // Startup ready signal
    if (msg.ready && !keeperReady) {
      keeperReady = true;
      process.stderr.write(`[loom-canvas] desktop-keeper ready (pid ${msg.pid})\n`);
      return;
    }

    // Response to a pending command
    const pending = keeperPending.get(msg.id);
    if (pending) {
      keeperPending.delete(msg.id);
      if (msg.ok) {
        pending.resolve(msg.result);
      } else {
        pending.reject(new Error(msg.error || 'keeper error'));
      }
    }
  });

  keeperProc.stderr.on('data', (d) => {
    process.stderr.write('[keeper-err] ' + d.toString());
  });

  keeperProc.on('exit', (code) => {
    process.stderr.write(`[loom-canvas] desktop-keeper exited (code=${code}), restarting...\n`);
    keeperReady = false;
    keeperProc = null;
    // Reject all pending with an error
    for (const [id, pending] of keeperPending) {
      pending.reject(new Error('keeper process died'));
    }
    keeperPending.clear();
    // Restart after brief delay
    setTimeout(startKeeper, 1000);
  });
}

/**
 * Send a command to the keeper and return a Promise that resolves to the result.
 */
function keeperCommand(cmd, name = undefined, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (!keeperProc || keeperProc.killed) {
      startKeeper();
      // Give it a moment to start, then retry
      setTimeout(() => keeperCommand(cmd, name, timeoutMs).then(resolve, reject), 1500);
      return;
    }
    if (!keeperReady) {
      // Poll until ready
      const poll = setInterval(() => {
        if (keeperReady) {
          clearInterval(poll);
          keeperCommand(cmd, name, timeoutMs).then(resolve, reject);
        }
      }, 100);
      setTimeout(() => {
        clearInterval(poll);
        reject(new Error('keeper not ready after timeout'));
      }, timeoutMs);
      return;
    }

    const id = keeperIdCounter++;
    const timer = setTimeout(() => {
      keeperPending.delete(id);
      reject(new Error(`keeper command '${cmd}' timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    keeperPending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); }
    });

    const req = { id, cmd };
    if (name !== undefined) req.name = name;
    keeperProc.stdin.write(JSON.stringify(req) + '\n');
  });
}

// Start keeper immediately when MCP server launches
startKeeper();

// ---------- State helpers ----------

function loadState() {
  if (!existsSync(STATE_FILE)) {
    return { active_canvas: 0, agent_contexts: {}, virtual_canvases: [] };
  }
  return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
}

function saveState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

// ---------- PowerShell runner ----------

function ps(script) {
  const escaped = script.replace(/"/g, '\\"');
  const result = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-Command', script
  ], { encoding: 'utf8', timeout: 15000 });
  return result.trim();
}

// ---------- Display enumeration ----------

const LIST_DISPLAYS_PS = `
Add-Type -AssemblyName System.Windows.Forms
$screens = [System.Windows.Forms.Screen]::AllScreens
$i = 0
foreach ($s in $screens) {
  [pscustomobject]@{
    index = $i
    name = $s.DeviceName
    width = $s.Bounds.Width
    height = $s.Bounds.Height
    x = $s.Bounds.X
    y = $s.Bounds.Y
    isPrimary = $s.Primary
    bitsPerPixel = $s.BitsPerPixel
  }
  $i++
} | ConvertTo-Json -Compress
`;

function listDisplays() {
  try {
    const raw = ps(LIST_DISPLAYS_PS);
    const parsed = JSON.parse(raw);
    // Normalise: single monitor returns object, multiple returns array
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (e) {
    return [{ error: e.message }];
  }
}

// ---------- Window enumeration ----------

/**
 * Returns top-level windows whose center point falls within the bounding rect
 * of a given display index. Uses PowerShell + user32 EnumWindows + MonitorFromWindow.
 */
function listWindowsOn(canvasId) {
  const displays = listDisplays();
  const display = displays[canvasId];
  if (!display) return { error: `No display at index ${canvasId}` };

  const psScript = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class WinEnum {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lp, IntPtr p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr p);
  public static List<string[]> GetWindows() {
    var list = new List<string[]>();
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      if (sb.Length == 0) return true;
      list.Add(new string[]{ h.ToString(), sb.ToString(),
        r.Left.ToString(), r.Top.ToString(), r.Right.ToString(), r.Bottom.ToString() });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

$x0=${display.x}; $y0=${display.y}; $x1=${display.x + display.width}; $y1=${display.y + display.height}

$windows = [WinEnum]::GetWindows()
$result = @()
foreach ($w in $windows) {
  $cx = ([int]$w[2] + [int]$w[4]) / 2
  $cy = ([int]$w[3] + [int]$w[5]) / 2
  if ($cx -ge $x0 -and $cx -lt $x1 -and $cy -ge $y0 -and $cy -lt $y1) {
    $result += [pscustomobject]@{hwnd=$w[0]; title=$w[1]; left=[int]$w[2]; top=[int]$w[3]; right=[int]$w[4]; bottom=[int]$w[5]}
  }
}
$result | ConvertTo-Json -Compress
`;

  try {
    const raw = ps(psScript);
    if (!raw || raw === 'null') return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (e) {
    return { error: e.message };
  }
}

// ---------- Per-display screenshot ----------

function screenshotCanvas(canvasId, outPath) {
  const displays = listDisplays();
  const d = displays[canvasId];
  if (!d) return { error: `No display at index ${canvasId}` };

  const ts = Date.now();
  const dest = outPath || `C:\\Users\\isaac\\.loom\\canvas\\screenshots\\canvas-${canvasId}-${ts}.png`;

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$screen = [System.Windows.Forms.Screen]::AllScreens[${canvasId}]
$b = New-Object System.Drawing.Bitmap($screen.Bounds.Width, $screen.Bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen($screen.Bounds.Location, [System.Drawing.Point]::Empty, $screen.Bounds.Size)
$g.Dispose()
$b.Save("${dest.replace(/\\/g, '\\\\')}")
$b.Dispose()
Write-Output "${dest.replace(/\\/g, '\\\\')}"
`;

  try {
    // Ensure screenshot dir exists
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', `New-Item -ItemType Directory -Force -Path "C:\\Users\\isaac\\.loom\\canvas\\screenshots" | Out-Null`
    ]);
    const result = ps(psScript);
    return { path: result, canvas_id: canvasId, display: d };
  } catch (e) {
    return { error: e.message };
  }
}

// ---------- Attach window to canvas ----------

function attachWindow(hwnd, canvasId) {
  const displays = listDisplays();
  const d = displays[canvasId];
  if (!d) return { error: `No display at index ${canvasId}` };

  // Move window to canvas and resize to fill it
  const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinMover {
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int h2, bool repaint);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
"@
$hwnd = [IntPtr]${hwnd}
[WinMover]::ShowWindow($hwnd, 9) | Out-Null  # SW_RESTORE
[WinMover]::MoveWindow($hwnd, ${d.x}, ${d.y}, ${d.width}, ${d.height}, $true) | Out-Null
Write-Output "moved"
`;

  try {
    const result = ps(psScript);
    return { status: result, hwnd, canvas_id: canvasId, rect: { x: d.x, y: d.y, w: d.width, h: d.height } };
  } catch (e) {
    return { error: e.message };
  }
}

// ---------- Multi-instance VDD helpers ----------

/**
 * Get current screen count via AllScreens.
 */
function getScreenCount() {
  try {
    const raw = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens.Count'
    ], { encoding: 'utf8', timeout: 5000 });
    return parseInt(raw.trim(), 10);
  } catch { return 0; }
}

/**
 * Run a PowerShell script elevated via Start-Process -Verb RunAs.
 * Writes output to a temp log file and returns it.
 * scriptContent: string of PS code to execute.
 */
function runElevated(scriptContent, logSuffix = 'elevated') {
  const tmpScript = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-${logSuffix}.ps1`;
  const tmpLog = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-${logSuffix}.log`;
  writeFileSync(tmpScript, scriptContent, 'utf8');
  const proc = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-Command',
    `$p = Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${tmpScript}' -Verb RunAs -PassThru -Wait; $p.ExitCode`
  ], { encoding: 'utf8', timeout: 30000 });
  // Read log if it exists
  if (existsSync(tmpLog)) {
    return readFileSync(tmpLog, 'utf8').trim();
  }
  return proc.trim();
}

/**
 * Get all ROOT\MTTVDD\* instance IDs currently registered.
 */
function getVddInstances() {
  try {
    const raw = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      `Get-PnpDevice -Class Display | Where-Object { $_.InstanceId -like 'ROOT\\MTTVDD\\*' } | Select-Object -ExpandProperty InstanceId | ConvertTo-Json -Compress`
    ], { encoding: 'utf8', timeout: 8000 });
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null') return [];
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch { return []; }
}

/**
 * Poll AllScreens until count reaches expectedCount, or timeout.
 * Returns true if target count reached.
 */
function waitForMonitorCount(expectedCount, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const count = getScreenCount();
    if (count >= expectedCount) return true;
    try {
      execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-Command', 'Start-Sleep -Milliseconds 800'
      ], { encoding: 'utf8', timeout: 3000 });
    } catch { break; }
  }
  return false;
}

// ---------- VDD create (multi-instance, non-disruptive) ----------

/**
 * Create a new VDD device instance WITHOUT touching existing instances.
 * Strategy:
 *   1. Record existing ROOT\MTTVDD\* instance IDs and screen count.
 *   2. Run create-device.ps1 elevated (SetupAPI DIF_REGISTERDEVICE) -> new ROOT\MTTVDD\NNNN appears.
 *   3. Run pnputil /add-driver oem347.inf /install elevated -> driver binds to all unbound instances.
 *   4. Poll AllScreens until count increases.
 *   5. Detect new instance ID (diff old vs new) and new DISPLAY name (diff old vs new screens).
 *   6. Record in state.json with instance_id for later targeted destroy.
 */
function createVirtualCanvas(width = 1920, height = 1080, hz = 60, label) {
  const driverInstalled = existsSync(VDD_SETTINGS_XML);

  if (!driverInstalled) {
    // Fallback mock if driver not installed at all
    const state = loadState();
    const mockId = 100 + (state.virtual_canvases || []).length;
    const mockCanvas = { id: mockId, width, height, hz, label: label || `loom-virtual-${mockId}`, status: 'mock', created: new Date().toISOString() };
    state.virtual_canvases = [...(state.virtual_canvases || []), mockCanvas];
    saveState(state);
    return {
      status: 'mock',
      canvas_id: mockId,
      message: 'VDD driver not installed. Canvas registered as mock. Install via C:\\Users\\isaac\\.loom\\canvas\\install\\install-vdd.ps1.',
      config: { width, height, hz }
    };
  }

  try {
    // Snapshot before state
    const instancesBefore = getVddInstances();
    const screensBefore = getScreenCount();
    const displaysBefore = listDisplays();

    // Step 1: Register new device node (elevated)
    const registerLog = `C:\\Users\\isaac\\.loom\\canvas\\install\\create-device-multi.log`;
    const registerScript = `
$logPath = '${registerLog.replace(/\\/g, '\\\\')}'; function Log($m) { "[$(Get-Date -f 'HH:mm:ss')] $m" | Add-Content $logPath }
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Text;
public class SetupApi3 {
  public const uint DIF_REGISTERDEVICE = 0x19; public const uint DIF_INSTALLDEVICE = 0x02;
  public const uint DICD_GENERATE_ID = 0x0001; public const uint SPDRP_HARDWAREID = 0x00000001;
  [StructLayout(LayoutKind.Sequential)] public struct SP_DEVINFO_DATA { public uint cbSize; public Guid ClassGuid; public uint DevInst; public IntPtr Reserved; }
  [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern IntPtr SetupDiCreateDeviceInfoList(ref Guid ClassGuid, IntPtr hwndParent);
  [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern bool SetupDiCreateDeviceInfo(IntPtr DeviceInfoSet, string DeviceName, ref Guid ClassGuid, string DeviceDescription, IntPtr hwndParent, uint CreationFlags, ref SP_DEVINFO_DATA DeviceInfoData);
  [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern bool SetupDiSetDeviceRegistryProperty(IntPtr DeviceInfoSet, ref SP_DEVINFO_DATA DeviceInfoData, uint Property, byte[] PropertyBuffer, uint PropertyBufferSize);
  [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern bool SetupDiCallClassInstaller(uint InstallFunction, IntPtr DeviceInfoSet, ref SP_DEVINFO_DATA DeviceInfoData);
  [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern bool SetupDiDestroyDeviceInfoList(IntPtr DeviceInfoSet);
}
"@
$DisplayClassGuid = [Guid]"{4D36E968-E325-11CE-BFC1-08002BE10318}"; $hwId = "Root\\\\MttVDD"
$devInfoSet = [SetupApi3]::SetupDiCreateDeviceInfoList([ref]$DisplayClassGuid, [IntPtr]::Zero)
$devInfoData = New-Object SetupApi3+SP_DEVINFO_DATA; $devInfoData.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($devInfoData)
$ok = [SetupApi3]::SetupDiCreateDeviceInfo($devInfoSet, "MttVDD", [ref]$DisplayClassGuid, "Virtual Display Driver", [IntPtr]::Zero, [SetupApi3]::DICD_GENERATE_ID, [ref]$devInfoData)
if (-not $ok) { Log "ERROR: SetupDiCreateDeviceInfo failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"; exit 1 }
$hwIdBytes = [Text.Encoding]::Unicode.GetBytes($hwId + "\`0\`0")
$ok2 = [SetupApi3]::SetupDiSetDeviceRegistryProperty($devInfoSet, [ref]$devInfoData, [SetupApi3]::SPDRP_HARDWAREID, $hwIdBytes, [uint32]$hwIdBytes.Length)
if (-not $ok2) { Log "ERROR: SetHwId failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"; exit 1 }
$ok3 = [SetupApi3]::SetupDiCallClassInstaller([SetupApi3]::DIF_REGISTERDEVICE, $devInfoSet, [ref]$devInfoData)
if (-not $ok3) { Log "ERROR: DIF_REGISTERDEVICE failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"; exit 1 }
[SetupApi3]::SetupDiCallClassInstaller([SetupApi3]::DIF_INSTALLDEVICE, $devInfoSet, [ref]$devInfoData) | Out-Null
[SetupApi3]::SetupDiDestroyDeviceInfoList($devInfoSet) | Out-Null
Log "DIF_REGISTERDEVICE OK"
`;
    const regTmpScript = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-register.ps1`;
    writeFileSync(regTmpScript, registerScript, 'utf8');
    execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      `Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${regTmpScript}' -Verb RunAs -PassThru -Wait`
    ], { encoding: 'utf8', timeout: 30000 });

    // Small pause for device enumeration to settle
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', 'Start-Sleep -Milliseconds 1500'], { encoding: 'utf8', timeout: 5000 });

    // Detect new instance ID
    const instancesAfterReg = getVddInstances();
    const newInstanceId = instancesAfterReg.find(id => !instancesBefore.includes(id));

    // Step 2: Bind driver to new instance (elevated pnputil /add-driver /install)
    const installLog = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-install.log`;
    const installScript = `
$out = & pnputil /add-driver "C:\\Windows\\INF\\oem347.inf" /install 2>&1
$out | Out-File '${installLog.replace(/\\/g, '\\\\')}' -Encoding utf8
`;
    const installTmpScript = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-install.ps1`;
    writeFileSync(installTmpScript, installScript, 'utf8');
    execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      `Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${installTmpScript}' -Verb RunAs -PassThru -Wait`
    ], { encoding: 'utf8', timeout: 30000 });

    // Poll for new monitor
    const appeared = waitForMonitorCount(screensBefore + 1);

    // Get final display list and detect new display
    const displaysAfter = listDisplays();
    const beforeNames = new Set(displaysBefore.map(d => d.name));
    const newDisplay = displaysAfter.find(d => !beforeNames.has(d.name) && !d.isPrimary);
    const fallbackX = 3000 + (displaysBefore.filter(d => d.x >= 3000).length) * 1920;

    // Assign canvas index (next available)
    const state = loadState();
    const existingIndices = (state.virtual_canvases || []).map(c => c.index);
    let nextIndex = 1;
    while (existingIndices.includes(nextIndex)) nextIndex++;

    const canvasLabel = label || `loom-virtual-${nextIndex}`;
    const installLogContent = existsSync(installLog) ? readFileSync(installLog, 'utf8').trim() : '';

    const newEntry = {
      index: nextIndex,
      label: canvasLabel,
      width,
      height,
      hz,
      x: newDisplay?.x ?? fallbackX,
      y: newDisplay?.y ?? 0,
      device_name: newDisplay?.name ?? null,
      instance_id: newInstanceId ?? null,
      driver: 'MttVDD',
      added: new Date().toISOString(),
      activated: appeared ? new Date().toISOString() : null,
      activation_method: 'SetupAPI-DIF_REGISTERDEVICE + pnputil /add-driver /install (multi-instance)'
    };
    state.virtual_canvases = [...(state.virtual_canvases || []), newEntry];
    saveState(state);

    return {
      status: appeared ? 'created' : 'registered-monitor-pending',
      canvas_id: nextIndex,
      label: canvasLabel,
      instance_id: newInstanceId ?? 'unknown',
      config: { width, height, hz },
      screens_before: screensBefore,
      screens_after: displaysAfter.length,
      appeared,
      new_display: newDisplay ?? null,
      displays: displaysAfter,
      install_log: installLogContent,
      note: appeared
        ? `Virtual monitor ${canvasLabel} created as new device instance ${newInstanceId}. Existing canvases not disturbed.`
        : `Device registered as ${newInstanceId ?? 'unknown'} but monitor not yet confirmed. Run loom__canvas__list to check.`
    };
  } catch (e) {
    return { error: e.message, stack: e.stack };
  }
}

// ---------- VDD destroy (targeted instance removal) ----------

/**
 * Destroy a virtual canvas by removing its specific device instance.
 * Uses pnputil /remove-device "ROOT\MTTVDD\NNNN" elevated.
 * Does NOT touch other instances or vdd_settings.xml.
 */
function destroyVirtualCanvas(canvasIndex) {
  const state = loadState();
  const canvas = (state.virtual_canvases || []).find(c => c.index === canvasIndex);

  if (!canvas) {
    return { error: `No virtual canvas at index ${canvasIndex}` };
  }

  const instanceId = canvas.instance_id;
  if (!instanceId) {
    return { error: `Canvas ${canvasIndex} has no instance_id — cannot target removal. Was it created before multi-instance support?` };
  }

  try {
    const removeLog = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-remove-${canvasIndex}.log`;
    const removeScript = `
$out = & pnputil /remove-device "${instanceId}" 2>&1
$out | Out-File '${removeLog.replace(/\\/g, '\\\\')}' -Encoding utf8
`;
    const removeTmpScript = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-remove-${canvasIndex}.ps1`;
    writeFileSync(removeTmpScript, removeScript, 'utf8');
    execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      `Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${removeTmpScript}' -Verb RunAs -PassThru -Wait`
    ], { encoding: 'utf8', timeout: 30000 });

    const removeLogContent = existsSync(removeLog) ? readFileSync(removeLog, 'utf8').trim() : '';

    // Update state
    state.virtual_canvases = state.virtual_canvases.filter(c => c.index !== canvasIndex);
    saveState(state);

    return {
      status: 'destroyed',
      canvas_index: canvasIndex,
      instance_id: instanceId,
      removed_label: canvas.label,
      pnputil_output: removeLogContent,
      note: `Device ${instanceId} removed. Other canvases not affected.`
    };
  } catch (e) {
    return { error: e.message };
  }
}

// Load input-router
import('./input-router.mjs').catch(() => {}); // side-effect: registers context store

// ---------- Desktop manager helpers (PowerShell PInvoke) ----------

const DESKTOP_MGR = 'C:\\Users\\isaac\\.loom\\canvas\\input\\desktop-manager.ps1';
const SEND_INPUT_HELPER = 'C:\\Users\\isaac\\.loom\\canvas\\input\\send-input-helper.ps1';

/**
 * Run a function defined in desktop-manager.ps1 and return parsed JSON output.
 * fnCall: e.g. "New-LoomDesktop -Name 'foo'" (already loads the .ps1 via dot-sourcing)
 */
function psDesktop(fnCall, timeoutMs = 15000) {
  const script = `. '${DESKTOP_MGR}'; ${fnCall} | ConvertTo-Json -Depth 10 -Compress`;
  try {
    const result = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', script
    ], { encoding: 'utf8', timeout: timeoutMs });
    const trimmed = result.trim();
    if (!trimmed || trimmed === 'null') return null;
    return JSON.parse(trimmed);
  } catch (e) {
    return { error: e.message, stderr: e.stderr?.toString().trim() };
  }
}

/**
 * Send input to a named desktop via the fresh-process helper.
 * Launches send-input-helper.ps1 as a clean child process so SetThreadDesktop succeeds.
 *
 * Payload is written to a temp file and passed via -PayloadFile to avoid Windows
 * CreateProcess argument quoting stripping the JSON double-quotes.
 */
function sendInputToDesktop(desktopName, type, payload) {
  const ts = Date.now();
  const payloadFile = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-payload-${ts}.json`;
  const outFile = `C:\\Users\\isaac\\.loom\\canvas\\install\\tmp-siresult-${ts}.json`;

  try {
    // Write payload to temp file (avoids CLI quoting issues with JSON)
    writeFileSync(payloadFile, JSON.stringify(payload), 'utf8');

    const result = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', SEND_INPUT_HELPER,
      '-Desktop', desktopName,
      '-Type', type,
      '-PayloadFile', payloadFile,
      '-OutFile', outFile
    ], { encoding: 'utf8', timeout: 20000 });

    if (existsSync(outFile)) {
      const raw = readFileSync(outFile, 'utf8').trim();
      return JSON.parse(raw);
    }
    return { status: 'error', error: 'Helper produced no output file', stderr: result };
  } catch (e) {
    return { error: e.message, stderr: e.stderr?.toString().trim() };
  } finally {
    try { if (existsSync(payloadFile)) { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', `Remove-Item -Path '${payloadFile.replace(/\\/g, '\\\\')}','${outFile.replace(/\\/g, '\\\\')}' -ErrorAction SilentlyContinue`
    ], { encoding: 'utf8', timeout: 3000 }); }} catch { /* ignore */ }
  }
}

// ---------- MCP JSON-RPC over stdio ----------

const tools = {
  loom__canvas__list: {
    description: 'List all display canvases (physical + virtual). Returns index, name, resolution, position, primary flag.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    handler: () => {
      const displays = listDisplays();
      const state = loadState();
      return {
        displays,
        active_canvas: state.active_canvas ?? 0,
        virtual_canvases: state.virtual_canvases ?? [],
        driver_installed: existsSync(VDD_SETTINGS_XML),
        note: displays[0]?.error ? 'Display query failed' : `${displays.length} display(s) found`
      };
    }
  },

  loom__canvas__create: {
    description: 'Create a virtual monitor canvas via VDD. Registers a NEW device instance (ROOT\\MTTVDD\\NNNN) without touching existing instances — no restart of existing canvases. Uses SetupAPI DIF_REGISTERDEVICE + pnputil /add-driver /install elevated. Updates state.json with instance_id for targeted destroy.',
    inputSchema: {
      type: 'object',
      properties: {
        width: { type: 'number', default: 1920, description: 'Width in pixels' },
        height: { type: 'number', default: 1080, description: 'Height in pixels' },
        hz: { type: 'number', default: 60, description: 'Refresh rate in Hz' },
        label: { type: 'string', description: 'Optional label for the canvas (e.g. "agent-workspace-1")' }
      },
      required: []
    },
    handler: ({ width = 1920, height = 1080, hz = 60, label } = {}) => createVirtualCanvas(width, height, hz, label)
  },

  loom__canvas__destroy: {
    description: 'Destroy a virtual canvas by index. Removes the specific device instance (ROOT\\MTTVDD\\NNNN) via pnputil /remove-device elevated. Does NOT touch other instances or vdd_settings.xml. Requires canvas was created with multi-instance support (has instance_id in state.json).',
    inputSchema: {
      type: 'object',
      properties: {
        canvas_index: { type: 'number', description: 'Virtual canvas index to remove (as stored in state.json virtual_canvases[].index)' }
      },
      required: ['canvas_index']
    },
    handler: ({ canvas_index }) => destroyVirtualCanvas(canvas_index)
  },

  loom__canvas__attach: {
    description: 'Move a window (by HWND integer) onto a specific canvas display. Works on physical displays now; on virtual displays after VDD install.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Window handle (HWND) as integer' },
        canvas_id: { type: 'number', description: 'Display index (0=left monitor, 1=right monitor, 2+=virtual)' }
      },
      required: ['hwnd', 'canvas_id']
    },
    handler: ({ hwnd, canvas_id }) => attachWindow(hwnd, canvas_id)
  },

  loom__canvas__screenshot: {
    description: 'Capture a screenshot of one display canvas by index. Saves to .loom/canvas/screenshots/ and returns the file path.',
    inputSchema: {
      type: 'object',
      properties: {
        canvas_id: { type: 'number', description: 'Display index' },
        out_path: { type: 'string', description: 'Optional output path override' }
      },
      required: ['canvas_id']
    },
    handler: ({ canvas_id, out_path }) => screenshotCanvas(canvas_id, out_path)
  },

  loom__canvas__list_windows_on: {
    description: 'List all visible top-level windows whose center falls within a canvas display rectangle.',
    inputSchema: {
      type: 'object',
      properties: {
        canvas_id: { type: 'number', description: 'Display index' }
      },
      required: ['canvas_id']
    },
    handler: ({ canvas_id }) => listWindowsOn(canvas_id)
  },

  loom__canvas__spectate_url: {
    description: 'Return VNC/RDP spectate URL for a canvas, or setup instructions if not configured.',
    inputSchema: {
      type: 'object',
      properties: {
        canvas_id: { type: 'number', description: 'Display index' }
      },
      required: ['canvas_id']
    },
    handler: ({ canvas_id }) => ({
      status: 'not-configured',
      canvas_id,
      message: 'Spectate not yet configured. To enable: install TightVNC or TigerVNC scoped to display index ' + canvas_id + ', then expose the port (localhost only or Tailscale). Update state.json with { "spectate_urls": { "' + canvas_id + '": "vnc://localhost:59' + (100 + canvas_id) + '" } }.',
      setup_options: ['TightVNC (per-monitor mode)', 'TigerVNC', 'Sunshine + Moonlight (low-latency game streaming over LAN)']
    })
  },

  loom__input__send_click: {
    description: 'Send a left mouse click (WM_LBUTTONDOWN + WM_LBUTTONUP) to a specific window HWND at window-relative coordinates. The system cursor does NOT move. Works without focusing the window.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for input context routing' },
        hwnd: { type: 'number', description: 'Target window HWND' },
        x: { type: 'number', description: 'Window-relative X coordinate' },
        y: { type: 'number', description: 'Window-relative Y coordinate' }
      },
      required: ['hwnd', 'x', 'y']
    },
    handler: async ({ agent_id, hwnd, x, y }) => {
      const { sendClick } = await import('./input-router.mjs');
      return sendClick(hwnd, x, y, agent_id);
    }
  },

  loom__input__send_key: {
    description: 'Send WM_KEYDOWN + WM_KEYUP to a specific HWND without stealing focus. Key is a virtual-key code (e.g., 0x0D for Enter, 0x08 for Backspace) or a named key string.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string' },
        hwnd: { type: 'number', description: 'Target window HWND' },
        key: { type: 'string', description: 'Virtual key name (Enter, Backspace, Tab, F5, etc.) or hex code (0x0D)' }
      },
      required: ['hwnd', 'key']
    },
    handler: async ({ agent_id, hwnd, key }) => {
      const { sendKey } = await import('./input-router.mjs');
      return sendKey(hwnd, key, agent_id);
    }
  },

  loom__input__type: {
    description: 'Send WM_CHAR messages for each character in text to a specific HWND. Text lands in the target without focus grab or cursor movement. Note: some modern apps (UWP, Electron) may require fallback to SendInput with AttachThreadInput.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string' },
        hwnd: { type: 'number', description: 'Target window HWND' },
        text: { type: 'string', description: 'Text to type into the window' }
      },
      required: ['hwnd', 'text']
    },
    handler: async ({ agent_id, hwnd, text }) => {
      const { sendText } = await import('./input-router.mjs');
      return sendText(hwnd, text, agent_id);
    }
  },

  // ---- Phase 2: Multi-Desktop isolation tools ----

  loom__input__create_desktop: {
    description: 'Create a new Win32 Desktop object on WinSta0. Each desktop has its own keyboard focus, cursor position, and clipboard — agents on different desktops cannot interfere with each other or Isaac\'s Default desktop. Returns desktop name and handle info.',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Desktop label/name (e.g. "loom-agent-1"). Must be unique within WinSta0. Recommended prefix: loom-agent-<id>.' }
      },
      required: ['label']
    },
    handler: async ({ label }) => {
      // Sanitize name: only alphanum + hyphens
      const name = label.replace(/[^a-zA-Z0-9\-_]/g, '-').slice(0, 64);
      try {
        const result = await keeperCommand('create', name);
        return result;
      } catch (e) {
        return { error: e.message };
      }
    }
  },

  loom__input__spawn_on_desktop: {
    description: 'Launch an executable pinned to a named Loom desktop via CreateProcessW with STARTUPINFOW.lpDesktop set. The spawned process gets the desktop\'s own cursor and focus — it cannot see or affect Isaac\'s Default desktop. Returns PID.',
    inputSchema: {
      type: 'object',
      properties: {
        desktop: { type: 'string', description: 'Desktop name (as returned by loom__input__create_desktop)' },
        exe: { type: 'string', description: 'Full path to executable (e.g. "C:\\\\Windows\\\\System32\\\\notepad.exe")' },
        args: { type: 'string', description: 'Command-line arguments (optional)', default: '' },
        cwd: { type: 'string', description: 'Working directory for the process (optional)' }
      },
      required: ['desktop', 'exe']
    },
    handler: ({ desktop, exe, args = '', cwd }) => {
      const cwdPart = cwd ? `-Cwd '${cwd.replace(/'/g, "''")}'` : '';
      return psDesktop(
        `Start-OnLoomDesktop -Name '${desktop}' -Exe '${exe.replace(/'/g, "''")}' -Args '${(args||'').replace(/'/g, "''")}' ${cwdPart}`,
        30000
      );
    }
  },

  loom__input__send_input_to_desktop: {
    description: 'Send real OS-level input (mouse or keyboard) scoped to a named desktop. Uses SetThreadDesktop + SendInput in a fresh child process — Isaac\'s Default desktop cursor and keyboard state are NOT affected. For mouse: provide x,y (virtual-screen pixel coords on the desktop) + action. For keyboard: provide an array of key names/chars.',
    inputSchema: {
      type: 'object',
      properties: {
        desktop: { type: 'string', description: 'Target desktop name' },
        type: {
          type: 'string',
          enum: ['mouse', 'keyboard'],
          description: 'Input type'
        },
        payload: {
          type: 'object',
          description: 'For mouse: { x, y, button:"left"|"right", action:"click"|"move"|"down"|"up" }. For keyboard: { keys: ["a","Enter","Tab",...] }'
        }
      },
      required: ['desktop', 'type', 'payload']
    },
    handler: ({ desktop, type, payload }) => {
      return sendInputToDesktop(desktop, type, payload);
    }
  },

  loom__input__list_desktops: {
    description: 'List all Win32 Desktop objects in WinSta0 (the interactive window station). Returns names, whether keeper-managed, and handle pointers. Always includes "Default" (Isaac\'s desktop).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    handler: async () => {
      try {
        const result = await keeperCommand('list');
        const desktops = Array.isArray(result) ? result : [result];
        return { desktops, count: desktops.length };
      } catch (e) {
        return { error: e.message };
      }
    }
  },

  loom__input__destroy_desktop: {
    description: 'Release the keeper\'s handle on a Loom desktop. The OS destroys the desktop object once all process references drop. Safe to call; does not affect Isaac\'s Default desktop. To kill processes on the desktop first, use loom__input__spawn_on_desktop to launch a kill script, or manage PIDs separately.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Desktop name to destroy (must be a keeper-managed desktop, not "Default")' }
      },
      required: ['name']
    },
    handler: async ({ name }) => {
      if (name.toLowerCase() === 'default') {
        return { error: 'Cannot destroy the Default desktop.' };
      }
      try {
        const result = await keeperCommand('destroy', name, 20000);
        return result;
      } catch (e) {
        return { error: e.message };
      }
    }
  }
};

// ---------- MCP stdio transport (minimal JSON-RPC 2.0) ----------

let buffer = '';

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\n');
  buffer = lines.pop();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    handleMessage(trimmed);
  }
});

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handleMessage(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }

  const { id, method, params } = msg;

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'loom-canvas', version: '0.1.0' }
      }
    });
  }

  if (method === 'tools/list') {
    const toolList = Object.entries(tools).map(([name, t]) => ({
      name,
      description: t.description,
      inputSchema: t.inputSchema
    }));
    return send({ jsonrpc: '2.0', id, result: { tools: toolList } });
  }

  if (method === 'tools/call') {
    const { name, arguments: args } = params;
    const tool = tools[name];
    if (!tool) {
      return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Tool not found: ${name}` } });
    }
    try {
      const result = await tool.handler(args || {});
      return send({
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
      });
    } catch (e) {
      return send({
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify({ error: e.message }) }] }
      });
    }
  }

  if (method === 'notifications/initialized') return; // no response needed

  send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
}

process.on('uncaughtException', (e) => {
  process.stderr.write('[loom-canvas] uncaught: ' + e.message + '\n');
});

process.on('exit', () => {
  // Gracefully shutdown the keeper so it cleans up desktop handles
  if (keeperProc && !keeperProc.killed) {
    try {
      keeperProc.stdin.write(JSON.stringify({ id: 0, cmd: 'shutdown' }) + '\n');
    } catch { /* ignore */ }
  }
});

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

process.stderr.write('[loom-canvas] MCP server started (phase 1 scaffold)\n');
