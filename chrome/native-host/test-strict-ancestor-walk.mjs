/**
 * Unit-style sanity test for strictAncestorWalk().
 * Injects fake proc maps so no Chrome/PowerShell needed.
 * Run: node test-strict-ancestor-walk.mjs
 */

// ---- Inline copies of the pure functions (no I/O, no process.pid) ----

function parseProfileDirArg(cmdline) {
  if (!cmdline) return null;
  const m = cmdline.match(/--profile-directory=("([^"]+)"|(\S+))/);
  if (!m) return null;
  return (m[2] || m[3] || "").trim();
}

function slugify(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "default";
}

function isChromeExe(name) {
  return name === "chrome.exe" || name.endsWith("\\chrome.exe");
}

function strictAncestorWalk(startPid, procMap, maxHops = 12) {
  const chainPids = [];
  let lastChrome = null;
  let pid = startPid;

  for (let hop = 0; hop <= maxHops; hop++) {
    const proc = procMap.get(pid);
    if (!proc) break;
    chainPids.push(pid);

    if (isChromeExe(proc.name)) {
      lastChrome = proc;
    }

    const ppid = proc.ppid;
    const parentProc = procMap.get(ppid);
    const parentIsChrome = parentProc && isChromeExe(parentProc.name);

    if (!ppid || ppid === pid || ppid <= 4 || !parentProc) break;

    if (isChromeExe(proc.name) && !parentIsChrome) break;

    pid = ppid;
  }

  const chainStr = chainPids.join("→");

  if (!lastChrome) {
    console.log(`  walk: no chrome.exe in chain from pid=${startPid}. chain=${chainStr}`);
    return null;
  }

  const broker = lastChrome;
  const profileDir = parseProfileDirArg(broker.cmdline);

  if (profileDir) {
    const slug = slugify(profileDir);
    console.log(`  walk: chain=${chainStr}, broker_pid=${broker.pid} → slug="${slug}"`);
    return slug;
  }

  const hasTypeFlag = /--type=\S+/.test(broker.cmdline);
  if (!hasTypeFlag) {
    console.log(`  walk: chain=${chainStr}, broker_pid=${broker.pid}, no --profile-directory, no --type= → slug="default"`);
    return "default";
  }

  console.log(`  walk: chain=${chainStr}, broker_pid=${broker.pid}, has --type= but no --profile-directory — ambiguous, null`);
  return null;
}

// ---- Test helpers ----
let passed = 0;
let failed = 0;

function assert(label, actual, expected) {
  if (actual === expected) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.error(`  FAIL: ${label} — expected "${expected}", got "${actual}"`);
    failed++;
  }
}

/**
 * Build a fake process tree map. Each entry:
 *   pid, ppid, name, cmdline
 */
function buildMap(entries) {
  const m = new Map();
  for (const e of entries) m.set(e.pid, e);
  return m;
}

// ---- Test scenarios ----

console.log("\n=== Test 1: Single profile open (Profile 1) ===");
{
  // explorer(1000) → broker-P1(2000,--profile-directory="Profile 1") → extension(3000,--type=extension) → bridge(4000)
  const map = buildMap([
    { pid: 1000, ppid: 0,    name: "explorer.exe", cmdline: "" },
    { pid: 2000, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --profile-directory="Profile 1"` },
    { pid: 3000, ppid: 2000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=extension --profile-directory="Profile 1"` },
    { pid: 4000, ppid: 3000, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
  ]);
  const slug = strictAncestorWalk(4000, map);
  assert("Profile 1 single open", slug, "profile-1");
}

console.log("\n=== Test 2: Default profile (no --profile-directory in broker) ===");
{
  // explorer(1000) → broker-Default(2100, no --profile-directory) → utility(3100,--type=utility) → bridge(4100)
  const map = buildMap([
    { pid: 1000, ppid: 0,    name: "explorer.exe", cmdline: "" },
    { pid: 2100, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --flag-switches-begin --flag-switches-end` },
    { pid: 3100, ppid: 2100, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=utility` },
    { pid: 4100, ppid: 3100, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
  ]);
  const slug = strictAncestorWalk(4100, map);
  assert("Default profile (no flag)", slug, "default");
}

console.log("\n=== Test 3: Multiple profiles — each bridge resolves to its own profile ===");
{
  // Two profiles open simultaneously:
  //   Profile 2: explorer(1000) → broker-P2(2200) → ext(3200) → bridge-P2(4200)
  //   Profile 3: explorer(1000) → broker-P3(2300) → ext(3300) → bridge-P3(4300)
  const map = buildMap([
    { pid: 1000, ppid: 0,    name: "explorer.exe", cmdline: "" },
    // Profile 2 tree
    { pid: 2200, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --profile-directory="Profile 2"` },
    { pid: 3200, ppid: 2200, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=extension` },
    { pid: 4200, ppid: 3200, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
    // Profile 3 tree
    { pid: 2300, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --profile-directory="Profile 3"` },
    { pid: 3300, ppid: 2300, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=extension` },
    { pid: 4300, ppid: 3300, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
  ]);

  const slug2 = strictAncestorWalk(4200, map);
  assert("Profile 2 resolves correctly (not Profile 3)", slug2, "profile-2");

  const slug3 = strictAncestorWalk(4300, map);
  assert("Profile 3 resolves correctly (not Profile 2)", slug3, "profile-3");
}

console.log("\n=== Test 4: Default + Profile 1 both open ===");
{
  // Default: explorer(1000) → broker-Def(2400) → ext(3400) → bridge-Def(4400)
  // Profile 1: explorer(1000) → broker-P1(2500) → ext(3500) → bridge-P1(4500)
  const map = buildMap([
    { pid: 1000, ppid: 0,    name: "explorer.exe", cmdline: "" },
    { pid: 2400, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe"` },
    { pid: 3400, ppid: 2400, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=extension` },
    { pid: 4400, ppid: 3400, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
    { pid: 2500, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --profile-directory="Profile 1"` },
    { pid: 3500, ppid: 2500, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=extension` },
    { pid: 4500, ppid: 3500, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
  ]);

  const slugDef = strictAncestorWalk(4400, map);
  assert("Default resolves to 'default' when Profile 1 also open", slugDef, "default");

  const slugP1 = strictAncestorWalk(4500, map);
  assert("Profile 1 resolves correctly when Default also open", slugP1, "profile-1");
}

console.log("\n=== Test 5: Deep tree (extra intermediate chrome children) ===");
{
  // broker-P2(2600) → crashpad(3600) → gpu(3601) → renderer(3602) → ext(3603) → bridge(4600)
  const map = buildMap([
    { pid: 1000, ppid: 0,    name: "explorer.exe", cmdline: "" },
    { pid: 2600, ppid: 1000, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --profile-directory="Profile 2"` },
    { pid: 3600, ppid: 2600, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=crashpad-handler` },
    { pid: 3601, ppid: 3600, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=gpu-process` },
    { pid: 3602, ppid: 3601, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=renderer` },
    { pid: 3603, ppid: 3602, name: "chrome.exe",   cmdline: `"C:\\chrome.exe" --type=extension` },
    { pid: 4600, ppid: 3603, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
  ]);
  const slug = strictAncestorWalk(4600, map);
  assert("Deep tree Profile 2", slug, "profile-2");
}

console.log("\n=== Test 6: Bridge started by non-chrome parent (edge case) ===");
{
  // Bridge started directly by cmd.exe (not by Chrome extension) — no chrome in chain
  const map = buildMap([
    { pid: 1000, ppid: 0,    name: "explorer.exe", cmdline: "" },
    { pid: 2700, ppid: 1000, name: "cmd.exe",      cmdline: "cmd.exe /c node loom-bridge.mjs" },
    { pid: 4700, ppid: 2700, name: "node.exe",     cmdline: "node loom-bridge.mjs" },
  ]);
  const slug = strictAncestorWalk(4700, map);
  assert("No chrome ancestor → null (fallback to hint)", slug, null);
}

// ---- Summary ----
console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
