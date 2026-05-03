/**
 * loom-canvas input-router.mjs
 *
 * Per-agent isolated input delivery to specific HWNDs.
 * Bypasses the system cursor entirely — Isaac's mouse never moves.
 *
 * Win32 strategy: PowerShell Add-Type PInvoke (no native npm deps required).
 *
 * Message types used:
 *   WM_LBUTTONDOWN = 0x0201
 *   WM_LBUTTONUP   = 0x0202
 *   WM_KEYDOWN     = 0x0100
 *   WM_KEYUP       = 0x0101
 *   WM_CHAR        = 0x0102
 *
 * Why PostMessage (not SendMessage):
 *   PostMessage is async — queues message into target thread's message queue.
 *   This means we never block on the target window's message pump.
 *   SendMessage would block until the target processes the message, causing
 *   deadlocks if the target is busy or in a different thread context.
 *
 * HWND-targeted input limitation:
 *   Some modern apps (UWP, Electron >= v20, CEF-based apps) ignore WM_CHAR
 *   messages posted to their top-level HWND because they use Raw Input instead
 *   of the classic message loop. For those, the fallback is AttachThreadInput +
 *   SendInput, which is documented at the bottom of this file.
 *
 * Agent context model:
 *   Each agent gets: { canvas_id, target_hwnd, agent_id }
 *   Stored in-memory (map below) + persisted to state.json for restart recovery.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = join(__dirname, '..', 'state.json');

// In-memory agent context store
const agentContexts = new Map();

// Virtual key name -> code mapping (common subset)
const VK_MAP = {
  Enter: 0x0D, Return: 0x0D,
  Backspace: 0x08,
  Tab: 0x09,
  Escape: 0x1B, Esc: 0x1B,
  Space: 0x20,
  Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28,
  Delete: 0x2E, Del: 0x2E,
  Home: 0x24, End: 0x23,
  PageUp: 0x21, PageDown: 0x22,
  F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73,
  F5: 0x74, F6: 0x75, F7: 0x76, F8: 0x77,
  F9: 0x78, F10: 0x79, F11: 0x7A, F12: 0x7B,
  A: 0x41, B: 0x42, C: 0x43, D: 0x44, E: 0x45,
  F: 0x46, G: 0x47, H: 0x48, I: 0x49, J: 0x4A,
  K: 0x4B, L: 0x4C, M: 0x4D, N: 0x4E, O: 0x4F,
  P: 0x50, Q: 0x51, R: 0x52, S: 0x53, T: 0x54,
  U: 0x55, V: 0x56, W: 0x57, X: 0x58, Y: 0x59, Z: 0x5A,
  Ctrl: 0x11, Alt: 0x12, Shift: 0x10
};

// ---------- PowerShell PInvoke shim (generated once, reused) ----------

const PINVOKE_HEADER = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinMsg {
  public const uint WM_LBUTTONDOWN = 0x0201;
  public const uint WM_LBUTTONUP   = 0x0202;
  public const uint WM_KEYDOWN     = 0x0100;
  public const uint WM_KEYUP       = 0x0101;
  public const uint WM_CHAR        = 0x0102;

  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);

  public static IntPtr MakeLParam(int lo, int hi) {
    return (IntPtr)((hi << 16) | (lo & 0xFFFF));
  }
}
"@
`;

function ps(script) {
  return execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-Command', PINVOKE_HEADER + '\n' + script
  ], { encoding: 'utf8', timeout: 10000 }).trim();
}

// ---------- Exported functions ----------

/**
 * Set or update an agent's input context.
 * agent_id -> { canvas_id, target_hwnd }
 */
export function setAgentContext(agent_id, canvas_id, hwnd) {
  agentContexts.set(agent_id, { canvas_id, hwnd, agent_id });
  // Persist to state.json
  if (existsSync(STATE_FILE)) {
    const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    state.agent_contexts = state.agent_contexts || {};
    state.agent_contexts[agent_id] = { canvas_id, hwnd };
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  }
  return { status: 'ok', agent_id, canvas_id, hwnd };
}

/**
 * Send a left-click to HWND at window-relative (x, y).
 * Uses PostMessage WM_LBUTTONDOWN + WM_LBUTTONUP.
 * System cursor does NOT move.
 */
export function sendClick(hwnd, x, y, agent_id = null) {
  const script = `
$hwnd = [IntPtr]${hwnd}
if (-not [WinMsg]::IsWindow($hwnd)) { Write-Output "FAIL:invalid_hwnd"; exit }
$lParam = [WinMsg]::MakeLParam(${Math.round(x)}, ${Math.round(y)})
[WinMsg]::PostMessage($hwnd, [WinMsg]::WM_LBUTTONDOWN, [IntPtr]0x0001, $lParam) | Out-Null
Start-Sleep -Milliseconds 30
[WinMsg]::PostMessage($hwnd, [WinMsg]::WM_LBUTTONUP, [IntPtr]0x0000, $lParam) | Out-Null
Write-Output "OK"
`;
  try {
    const result = ps(script);
    return { status: result.includes('OK') ? 'ok' : 'fail', hwnd, x, y, agent_id, method: 'PostMessage WM_LBUTTONDOWN/UP', cursor_moved: false };
  } catch (e) {
    return { status: 'error', error: e.message, hwnd, x, y };
  }
}

/**
 * Send WM_KEYDOWN + WM_KEYUP to HWND.
 * key: named key ('Enter', 'Tab', 'F5') or hex string ('0x0D') or single char ('a').
 */
export function sendKey(hwnd, key, agent_id = null) {
  let vkCode;

  if (typeof key === 'string' && key.startsWith('0x')) {
    vkCode = parseInt(key, 16);
  } else if (VK_MAP[key]) {
    vkCode = VK_MAP[key];
  } else if (key.length === 1) {
    vkCode = key.toUpperCase().charCodeAt(0);
  } else {
    return { status: 'error', error: `Unknown key: ${key}. Use named key (Enter, Tab, F5) or hex (0x0D).` };
  }

  const script = `
$hwnd = [IntPtr]${hwnd}
if (-not [WinMsg]::IsWindow($hwnd)) { Write-Output "FAIL:invalid_hwnd"; exit }
$vk = [IntPtr]${vkCode}
[WinMsg]::PostMessage($hwnd, [WinMsg]::WM_KEYDOWN, $vk, [IntPtr]0x00000001) | Out-Null
Start-Sleep -Milliseconds 30
[WinMsg]::PostMessage($hwnd, [WinMsg]::WM_KEYUP, $vk, [IntPtr]0xC0000001) | Out-Null
Write-Output "OK"
`;
  try {
    const result = ps(script);
    return { status: result.includes('OK') ? 'ok' : 'fail', hwnd, key, vk_code: '0x' + vkCode.toString(16).toUpperCase(), agent_id, method: 'PostMessage WM_KEYDOWN/UP', cursor_moved: false };
  } catch (e) {
    return { status: 'error', error: e.message, hwnd, key };
  }
}

/**
 * Send WM_CHAR for each character in text to HWND.
 * Works for classic Win32 controls (Notepad, Edit controls).
 * UWP/Electron apps may need AttachThreadInput + SendInput fallback (see below).
 */
export function sendText(hwnd, text, agent_id = null) {
  const chars = Array.from(text);
  const charCodes = chars.map(c => c.charCodeAt(0));

  const script = `
$hwnd = [IntPtr]${hwnd}
if (-not [WinMsg]::IsWindow($hwnd)) { Write-Output "FAIL:invalid_hwnd"; exit }
$chars = @(${charCodes.join(',')})
foreach ($c in $chars) {
  [WinMsg]::PostMessage($hwnd, [WinMsg]::WM_CHAR, [IntPtr]$c, [IntPtr]0x00000001) | Out-Null
  Start-Sleep -Milliseconds 10
}
Write-Output "OK:$($chars.Count)"
`;
  try {
    const result = ps(script);
    const ok = result.includes('OK');
    return {
      status: ok ? 'ok' : 'fail',
      hwnd, text,
      chars_sent: ok ? chars.length : 0,
      agent_id,
      method: 'PostMessage WM_CHAR',
      cursor_moved: false,
      note: 'WM_CHAR works for Win32 Edit controls (Notepad, classic dialogs). For UWP/Electron, use AttachThreadInput+SendInput fallback.'
    };
  } catch (e) {
    return { status: 'error', error: e.message, hwnd, text };
  }
}

/**
 * AttachThreadInput + SendInput fallback for UWP/Electron apps.
 *
 * Pattern (not yet implemented — documented for Phase 2):
 *
 *   1. GetWindowThreadProcessId(hwnd) -> targetThreadId
 *   2. GetCurrentThreadId() -> myThreadId
 *   3. AttachThreadInput(myThreadId, targetThreadId, TRUE)
 *   4. SetFocus(hwnd)          // now focus is "shared" with target thread
 *   5. SendInput(keydown+keyup events)
 *   6. AttachThreadInput(myThreadId, targetThreadId, FALSE) // detach
 *
 * Risk: AttachThreadInput is process-wide; if our process has multiple agents
 * running simultaneously, they share thread attachment state. Serialize
 * AttachThreadInput calls with a mutex to avoid races.
 *
 * This is implemented in Phase 2 as sendText_raw_input(hwnd, text).
 */
export function sendText_raw_input_STUB(hwnd, text) {
  return {
    status: 'stub',
    method: 'AttachThreadInput+SendInput',
    message: 'Raw input fallback not yet implemented. This handles UWP and Electron apps that ignore WM_CHAR. Implement in Phase 2.'
  };
}
