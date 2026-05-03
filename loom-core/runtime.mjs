import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import http from "node:http";
import { spawn, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MANIFEST_PATH = toForwardSlashes(path.join(__dirname, "manifest.json"));
const EXIT_SUCCESS = 0;
const EXIT_USER_ERROR = 1;
const EXIT_INFRA_ERROR = 2;
const EXIT_SUBSYSTEM_FAILURE = 3;
const LOG_ROTATE_BYTES = 10 * 1024 * 1024;
const DEFAULT_TAIL = 50;
const DEFAULT_HEALTH_TIMEOUT_MS = 10000;
const DEFAULT_HEARTBEAT_FILE_TOLERANCE_MS = 5 * 60 * 1000;
const LOOM_TASK_NAME = "Loom Process Manager";
const BIN_DIR = "C:/Users/isaac/.loom/bin";
const LOOM_CMD_PATH = "C:/Users/isaac/.loom/bin/loom.cmd";
const WIN_USER = process.env.USERNAME || "isaac";

const USAGE = `Usage:
  loom start [--all|<subsystem>]
  loom stop [--all|<subsystem>]
  loom restart [--all|<subsystem>]
  loom status
  loom logs [<subsystem>] [--tail N] [--follow]
  loom doctor [--install-task] [--install-path]
  loom version
  loom help

Exit codes:
  0 success
  1 user error
  2 infrastructure error
  3 subsystem failure`;

main().catch((error) => {
  console.error(`loom: ${error.message}`);
  process.exit(EXIT_INFRA_ERROR);
});

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    printUsage();
    process.exit(EXIT_SUCCESS);
  }

  if (argv.includes("--version")) {
    const manifest = loadManifest();
    console.log(manifest.version);
    process.exit(EXIT_SUCCESS);
  }

  const command = argv[0];
  const args = argv.slice(1);
  const manifest = loadManifest();

  ensureRuntimeDirectories(manifest);
  rotateSubsystemLogs(manifest);

  switch (command) {
    case "start":
      process.exit(await handleStart(manifest, args));
      return;
    case "stop":
      process.exit(await handleStop(manifest, args));
      return;
    case "restart":
      process.exit(await handleRestart(manifest, args));
      return;
    case "status":
      process.exit(await handleStatus(manifest));
      return;
    case "logs":
      process.exit(await handleLogs(manifest, args));
      return;
    case "doctor":
      process.exit(await handleDoctor(manifest, args));
      return;
    case "version":
      console.log(manifest.version);
      process.exit(EXIT_SUCCESS);
      return;
    case "help":
      printUsage();
      process.exit(EXIT_SUCCESS);
      return;
    default:
      console.error(`Unknown command: ${command}`);
      printUsage();
      process.exit(EXIT_USER_ERROR);
  }
}

function printUsage() {
  console.log(USAGE);
}

function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`manifest missing: ${MANIFEST_PATH}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  } catch (error) {
    throw new Error(`manifest invalid JSON: ${error.message}`);
  }
  validateManifest(parsed);
  return parsed;
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("manifest must be an object");
  }
  if (!manifest.version || !manifest.loom_root || !manifest.log_dir) {
    throw new Error("manifest missing required root fields");
  }
  if (!Array.isArray(manifest.subsystems)) {
    throw new Error("manifest.subsystems must be an array");
  }
  const names = new Set();
  for (const subsystem of manifest.subsystems) {
    if (!subsystem.name || !subsystem.layer || !subsystem.entry || !subsystem.healthcheck) {
      throw new Error(`manifest subsystem missing required fields: ${JSON.stringify(subsystem)}`);
    }
    if (names.has(subsystem.name)) {
      throw new Error(`duplicate subsystem name: ${subsystem.name}`);
    }
    names.add(subsystem.name);
  }
}

function ensureRuntimeDirectories(manifest) {
  fs.mkdirSync(manifest.log_dir, { recursive: true });
  fs.mkdirSync(stateDir(manifest), { recursive: true });
}

function rotateSubsystemLogs(manifest) {
  for (const subsystem of manifest.subsystems) {
    rotateLogIfNeeded(subsystem.log);
  }
}

function rotateLogIfNeeded(logPath) {
  const resolved = platformPath(logPath);
  if (!fs.existsSync(resolved)) {
    return;
  }
  const stats = fs.statSync(resolved);
  if (stats.size <= LOG_ROTATE_BYTES) {
    return;
  }
  const rotated = `${resolved}.1`;
  if (fs.existsSync(rotated)) {
    fs.rmSync(rotated, { force: true });
  }
  fs.renameSync(resolved, rotated);
}

async function handleStart(manifest, args) {
  const requested = parseTargetArg(args);
  const names = resolveStartTargets(manifest, requested);
  const sorted = topoSort(manifest, names);
  const summary = [];
  let failures = 0;

  for (const name of sorted) {
    const subsystem = getSubsystem(manifest, name);
    const outcome = await startSubsystem(manifest, subsystem, requested === null);
    summary.push(outcome);
    if (outcome.status === "failed") {
      failures += 1;
    }
  }

  printActionSummary("START", summary);
  return failures > 0 ? EXIT_SUBSYSTEM_FAILURE : EXIT_SUCCESS;
}

async function handleStop(manifest, args) {
  const requested = parseTargetArg(args);
  const names = resolveStopTargets(manifest, requested);
  const sorted = topoSort(manifest, names).reverse();
  const summary = [];
  let failures = 0;

  for (const name of sorted) {
    const subsystem = getSubsystem(manifest, name);
    const outcome = await stopSubsystem(manifest, subsystem);
    summary.push(outcome);
    if (outcome.status === "failed") {
      failures += 1;
    }
  }

  printActionSummary("STOP", summary);
  return failures > 0 ? EXIT_SUBSYSTEM_FAILURE : EXIT_SUCCESS;
}

async function handleRestart(manifest, args) {
  const requested = parseTargetArg(args);
  const stopNames = resolveStopTargets(manifest, requested);
  const stopSorted = topoSort(manifest, stopNames).reverse();
  const stopSummary = [];
  let failures = 0;

  for (const name of stopSorted) {
    const subsystem = getSubsystem(manifest, name);
    const outcome = await stopSubsystem(manifest, subsystem);
    stopSummary.push(outcome);
    if (outcome.status === "failed") {
      failures += 1;
    }
  }

  const startNames = resolveRestartTargets(manifest, requested);
  const startSorted = topoSort(manifest, startNames);
  const startSummary = [];

  for (const name of startSorted) {
    const subsystem = getSubsystem(manifest, name);
    const outcome = await startSubsystem(manifest, subsystem, requested === null, true);
    startSummary.push(outcome);
    if (outcome.status === "failed") {
      failures += 1;
    }
  }

  printActionSummary("RESTART-STOP", stopSummary);
  printActionSummary("RESTART-START", startSummary);
  return failures > 0 ? EXIT_SUBSYSTEM_FAILURE : EXIT_SUCCESS;
}

async function handleStatus(manifest) {
  const rows = [];
  let failing = false;

  for (const subsystem of manifest.subsystems) {
    const status = await getStatusRow(manifest, subsystem);
    rows.push(status);
    if (subsystem.status === "installed" && subsystem.always_on && status.status !== "running") {
      failing = true;
    }
  }

  printStatusTable(rows);
  return failing ? EXIT_SUBSYSTEM_FAILURE : EXIT_SUCCESS;
}

async function handleLogs(manifest, args) {
  const options = parseLogsArgs(manifest, args);
  const targets = options.subsystem ? [getSubsystem(manifest, options.subsystem)] : manifest.subsystems;

  for (const subsystem of targets) {
    const lines = readTailLines(subsystem.log, options.tail);
    if (targets.length === 1) {
      for (const line of lines) {
        console.log(line);
      }
    } else {
      for (const line of lines) {
        console.log(`[${subsystem.name}] ${line}`);
      }
    }
  }

  if (!options.follow) {
    return EXIT_SUCCESS;
  }

  await followLogs(targets);
  return EXIT_SUCCESS;
}

async function handleDoctor(manifest, args) {
  const installTask = args.includes("--install-task");
  const installPath = args.includes("--install-path");
  const checks = [];

  checks.push(runCheck("manifest-valid", () => validateManifest(manifest)));
  checks.push(runCheck("log-dir-writable", () => {
    ensureRuntimeDirectories(manifest);
    const probe = path.join(platformPath(manifest.log_dir), ".doctor-write-test");
    fs.writeFileSync(probe, "ok\n", "utf8");
    fs.rmSync(probe, { force: true });
  }));
  checks.push(runCheck("state-dir-writable", () => {
    const probe = path.join(platformPath(stateDir(manifest)), ".doctor-state-test");
    fs.writeFileSync(probe, "ok\n", "utf8");
    fs.rmSync(probe, { force: true });
  }));

  const pathInstalled = isPathInstalled();
  checks.push({
    name: "path-installed",
    status: pathInstalled ? "PASS" : "WARN",
    detail: pathInstalled ? `${BIN_DIR} present in user PATH` : `PATH not updated; run 'loom doctor --install-path' or use ${LOOM_CMD_PATH}`
  });

  const taskStatus = getScheduledTaskStatus(LOOM_TASK_NAME);
  checks.push({
    name: "scheduled-task",
    status: taskStatus.exists ? "PASS" : "WARN",
    detail: taskStatus.exists ? `${LOOM_TASK_NAME} ${taskStatus.state || "present"}` : `${LOOM_TASK_NAME} not installed`
  });

  for (const subsystem of manifest.subsystems) {
    const entryExists = subsystem.status !== "not-yet-installed" && entryExistsOnDisk(subsystem.entry);
    checks.push({
      name: `entry:${subsystem.name}`,
      status: subsystem.status === "not-yet-installed" ? "WARN" : entryExists ? "PASS" : "FAIL",
      detail: subsystem.status === "not-yet-installed" ? "not yet installed" : entryExists ? subsystem.entry.command : `missing ${subsystem.entry.command}`
    });
    const health = await checkHealth(manifest, subsystem, { allowMissingAsWarn: true });
    checks.push({
      name: `health:${subsystem.name}`,
      status: subsystem.status === "not-yet-installed" ? "WARN" : health.ok ? "PASS" : "WARN",
      detail: subsystem.status === "not-yet-installed" ? "not yet installed" : health.detail
    });
  }

  if (installPath) {
    checks.push(installPathEntry());
  }
  if (installTask) {
    checks.push(installScheduledTask());
  }

  printDoctorChecks(checks);
  const hasFail = checks.some((check) => check.status === "FAIL");
  return hasFail ? EXIT_INFRA_ERROR : EXIT_SUCCESS;
}

function installPathEntry() {
  if (isPathInstalled()) {
    return {
      name: "install-path",
      status: "PASS",
      detail: `${BIN_DIR} already present in user PATH`
    };
  }

  const command = [
    "$userPath = [Environment]::GetEnvironmentVariable('Path','User')",
    `$target = '${BIN_DIR}'`,
    "if (-not $userPath) { $userPath = '' }",
    "if (($userPath -split ';') -contains $target) { Write-Output 'already-present'; exit 0 }",
    "$newPath = if ([string]::IsNullOrWhiteSpace($userPath)) { $target } else { $userPath.TrimEnd(';') + ';' + $target }",
    "[Environment]::SetEnvironmentVariable('Path', $newPath, 'User')",
    "Write-Output 'installed'"
  ].join("; ");

  try {
    const output = execPowerShell(command).trim();
    return {
      name: "install-path",
      status: "PASS",
      detail: output === "already-present" ? `${BIN_DIR} already present in user PATH` : `${BIN_DIR} added to user PATH`
    };
  } catch (error) {
    return {
      name: "install-path",
      status: "FAIL",
      detail: error.message
    };
  }
}

function installScheduledTask() {
  const existing = getScheduledTaskStatus(LOOM_TASK_NAME);
  if (existing.exists) {
    return {
      name: "install-task",
      status: "PASS",
      detail: `${LOOM_TASK_NAME} already installed`
    };
  }

  const taskCommand = `schtasks /Create /F /SC ONLOGON /TN "${LOOM_TASK_NAME}" /TR "cmd.exe /c \\"${LOOM_CMD_PATH}\\" start --all" /RL LIMITED /RU "${WIN_USER}"`;
  try {
    execShell(taskCommand);
  } catch (error) {
    return {
      name: "install-task",
      status: "FAIL",
      detail: error.message
    };
  }

  const retryCommand = `schtasks /Change /TN "${LOOM_TASK_NAME}" /RI 1`;
  try {
    execShell(retryCommand);
  } catch {
  }

  const status = getScheduledTaskStatus(LOOM_TASK_NAME);
  return {
    name: "install-task",
    status: status.exists ? "PASS" : "FAIL",
    detail: status.exists ? `${LOOM_TASK_NAME} installed` : `could not verify ${LOOM_TASK_NAME}`
  };
}

function getScheduledTaskStatus(taskName) {
  const query = `schtasks /Query /TN "${taskName}" /FO LIST /V`;
  try {
    const output = execShell(query);
    const stateMatch = output.match(/Status:\s*(.+)/i) || output.match(/Scheduled Task State:\s*(.+)/i);
    return {
      exists: true,
      state: stateMatch ? stateMatch[1].trim() : "present"
    };
  } catch (error) {
    const message = combinedError(error);
    if (message.includes("cannot find the path specified")) {
      return { exists: false, state: null };
    }
    return { exists: false, state: `unavailable (${message})` };
  }
}

function isPathInstalled() {
  const userPath = process.env.Path || "";
  const tokens = userPath.split(";").map((token) => token.trim().toLowerCase()).filter(Boolean);
  return tokens.includes(BIN_DIR.toLowerCase());
}

async function startSubsystem(manifest, subsystem, startingAll = false, restartMode = false) {
  if (subsystem.status === "not-yet-installed") {
    return makeActionResult(subsystem.name, "skipped", "not-yet-installed");
  }
  if (subsystem.mode === "stateless" && startingAll) {
    return makeActionResult(subsystem.name, "skipped", "stateless");
  }
  if (subsystem.mode === "on-demand" && startingAll) {
    return makeActionResult(subsystem.name, "skipped", "on-demand");
  }

  const current = await checkHealth(manifest, subsystem, { allowMissingAsWarn: false });
  if (current.ok && !restartMode) {
    return makeActionResult(subsystem.name, "ok", "already-running");
  }
  if (current.ok && restartMode && subsystem.mode === "stateless") {
    return makeActionResult(subsystem.name, "ok", "stateless");
  }

  if (subsystem.mode === "stateless") {
    return runStatelessProbe(subsystem);
  }

  try {
    rotateLogIfNeeded(subsystem.log);
    if (subsystem.entry.kind === "task") {
      const taskName = subsystem.entry.task_name || subsystem.healthcheck.task_name || subsystem.name;
      execPowerShell(`Start-ScheduledTask -TaskName '${escapePowerShell(taskName)}'`);
    } else {
      const child = spawnManagedProcess(subsystem);
      if (subsystem.entry.kind !== "task") {
        fs.writeFileSync(platformPath(pidFilePath(manifest, subsystem.name)), `${child.pid}\n`, "utf8");
      }
    }
  } catch (error) {
    return makeActionResult(subsystem.name, "failed", error.message);
  }

  const ok = await waitForHealth(manifest, subsystem, DEFAULT_HEALTH_TIMEOUT_MS);
  if (!ok.ok) {
    return makeActionResult(subsystem.name, "failed", ok.detail);
  }
  return makeActionResult(subsystem.name, "ok", "started");
}

function runStatelessProbe(subsystem) {
  const exists = fs.existsSync(platformPath(subsystem.entry.command));
  if (!exists) {
    return makeActionResult(subsystem.name, "failed", "entry-missing");
  }
  return makeActionResult(subsystem.name, "ok", "stateless");
}

async function stopSubsystem(manifest, subsystem) {
  if (subsystem.status === "not-yet-installed") {
    return makeActionResult(subsystem.name, "skipped", "not-yet-installed");
  }
  if (subsystem.mode === "stateless") {
    return makeActionResult(subsystem.name, "ok", "stateless");
  }

  if (subsystem.entry.kind === "task") {
    const taskName = subsystem.entry.task_name || subsystem.healthcheck.task_name || subsystem.name;
    const taskStatus = getScheduledTaskStatus(taskName);
    if (!taskStatus.exists) {
      return makeActionResult(subsystem.name, "ok", "task-absent");
    }
    try {
      execPowerShell(`Stop-ScheduledTask -TaskName '${escapePowerShell(taskName)}'`);
      return makeActionResult(subsystem.name, "ok", "task-stopped");
    } catch (error) {
      return makeActionResult(subsystem.name, "failed", error.message);
    }
  }

  const pidPath = platformPath(pidFilePath(manifest, subsystem.name));
  const pid = readPidCandidate(manifest, subsystem);
  if (!pid) {
    const health = await checkHealth(manifest, subsystem, { allowMissingAsWarn: false });
    if (health.ok) {
      return makeActionResult(subsystem.name, "ok", "externally-managed");
    }
    return makeActionResult(subsystem.name, "ok", "already-stopped");
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error.code !== "ESRCH") {
      return makeActionResult(subsystem.name, "failed", error.message);
    }
  }

  await sleep(500);
  if (isPidAlive(pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") {
        return makeActionResult(subsystem.name, "failed", error.message);
      }
    }
  }

  if (fs.existsSync(pidPath)) {
    fs.rmSync(pidPath, { force: true });
  }
  return makeActionResult(subsystem.name, "ok", "stopped");
}

function spawnManagedProcess(subsystem) {
  const logPath = platformPath(subsystem.log);
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const logFd = fs.openSync(logPath, "a");

  if (subsystem.entry.kind === "node") {
    const args = [platformPath(subsystem.entry.command), ...(subsystem.entry.args || [])];
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      windowsHide: true
    });
    child.unref();
    fs.closeSync(logFd);
    return child;
  }

  if (subsystem.entry.kind === "powershell") {
    const args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      platformPath(subsystem.entry.command),
      ...(subsystem.entry.args || [])
    ];
    const child = spawn("powershell.exe", args, {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      windowsHide: true
    });
    child.unref();
    fs.closeSync(logFd);
    return child;
  }

  throw new Error(`unsupported entry kind: ${subsystem.entry.kind}`);
}

async function waitForHealth(manifest, subsystem, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const health = await checkHealth(manifest, subsystem, { allowMissingAsWarn: false });
    if (health.ok) {
      return health;
    }
    await sleep(500);
  }
  return {
    ok: false,
    detail: `healthcheck timeout after ${Math.round(timeoutMs / 1000)}s`
  };
}

async function getStatusRow(manifest, subsystem) {
  if (subsystem.status === "not-yet-installed") {
    return {
      subsystem: subsystem.name,
      layer: subsystem.layer,
      status: "missing",
      uptime: "--",
      lastLogLine: "(not installed)"
    };
  }

  const health = await checkHealth(manifest, subsystem, { allowMissingAsWarn: false });
  const pid = readPidCandidate(manifest, subsystem);
  const uptime = health.ok ? formatUptime(getUptimeMs(manifest, subsystem, pid)) : "--";
  return {
    subsystem: subsystem.name,
    layer: subsystem.layer,
    status: health.ok ? "running" : "stopped",
    uptime,
    lastLogLine: lastLogLine(subsystem.log)
  };
}

async function checkHealth(manifest, subsystem, options = {}) {
  if (subsystem.status === "not-yet-installed") {
    return { ok: false, detail: "not-yet-installed" };
  }

  const healthcheck = subsystem.healthcheck;
  switch (healthcheck.kind) {
    case "http":
      return checkHttpHealth(healthcheck.url);
    case "file":
      return checkFileHealth(healthcheck.path, healthcheck.tolerance_ms);
    case "process":
      return checkProcessHealth(manifest, subsystem, healthcheck.path);
    case "task":
      return checkTaskHealth(healthcheck.task_name || subsystem.entry.task_name || subsystem.name);
    default:
      return {
        ok: false,
        detail: `unsupported healthcheck kind: ${healthcheck.kind}`
      };
  }
}

function checkHttpHealth(urlString) {
  return new Promise((resolve) => {
    const request = http.get(urlString, { timeout: 3000 }, (response) => {
      const ok = response.statusCode >= 200 && response.statusCode < 300;
      response.resume();
      resolve({
        ok,
        detail: ok ? `HTTP ${response.statusCode}` : `HTTP ${response.statusCode}`
      });
    });
    request.on("timeout", () => {
      request.destroy(new Error("timeout"));
    });
    request.on("error", (error) => {
      resolve({
        ok: false,
        detail: `HTTP error: ${error.message}`
      });
    });
  });
}

function checkFileHealth(targetPath, toleranceMs = null) {
  const resolved = platformPath(targetPath);
  if (!fs.existsSync(resolved)) {
    return {
      ok: false,
      detail: `missing file: ${targetPath}`
    };
  }

  const stats = fs.statSync(resolved);
  const ageMs = Date.now() - stats.mtimeMs;
  if (toleranceMs != null && ageMs > toleranceMs) {
    return {
      ok: false,
      detail: `stale file: ${targetPath} (${formatAge(ageMs)})`
    };
  }

  return {
    ok: true,
    detail: toleranceMs != null ? `fresh file: ${targetPath}` : `file present: ${targetPath}`
  };
}

function checkProcessHealth(manifest, subsystem, pidSourcePath = null) {
  const pid = readPidCandidate(manifest, subsystem, pidSourcePath);
  if (!pid) {
    return {
      ok: false,
      detail: "no pid source"
    };
  }
  const alive = isPidAlive(pid);
  return {
    ok: alive,
    detail: alive ? `pid ${pid} alive` : `pid ${pid} dead`
  };
}

function checkTaskHealth(taskName) {
  const status = getScheduledTaskStatus(taskName);
  if (!status.exists) {
    return {
      ok: false,
      detail: `${taskName} missing`
    };
  }
  const state = (status.state || "").toLowerCase();
  return {
    ok: state.includes("running") || state.includes("ready"),
    detail: `${taskName} ${status.state}`
  };
}

function readPidCandidate(manifest, subsystem, explicitPath = null) {
  const candidates = [];
  if (explicitPath) {
    candidates.push(platformPath(explicitPath));
  }
  candidates.push(platformPath(pidFilePath(manifest, subsystem.name)));

  for (const candidate of candidates) {
    if (!candidate || !fs.existsSync(candidate)) {
      continue;
    }
    const raw = fs.readFileSync(candidate, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    if (Number.isFinite(pid) && pid > 0) {
      return pid;
    }
  }
  return null;
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function entryExistsOnDisk(entry) {
  if (!entry || entry.kind === "task") {
    return true;
  }
  return fs.existsSync(platformPath(entry.command));
}

function pidFilePath(manifest, name) {
  return `${stateDir(manifest)}/${name}.pid`;
}

function stateDir(manifest) {
  return `${manifest.loom_root}/loom-core/state`;
}

function topoSort(manifest, names) {
  const wanted = new Set(names);
  const temp = new Set();
  const perm = new Set();
  const ordered = [];

  const visit = (name) => {
    if (!wanted.has(name) || perm.has(name)) {
      return;
    }
    if (temp.has(name)) {
      throw new Error(`dependency cycle detected at ${name}`);
    }
    temp.add(name);
    const subsystem = getSubsystem(manifest, name);
    for (const dependency of subsystem.depends_on || []) {
      if (wanted.has(dependency)) {
        visit(dependency);
      }
    }
    temp.delete(name);
    perm.add(name);
    ordered.push(name);
  };

  for (const name of names) {
    visit(name);
  }

  return ordered;
}

function resolveStartTargets(manifest, requested) {
  if (!requested) {
    const base = manifest.subsystems
      .filter((subsystem) => subsystem.always_on || subsystem.mode === "stateless")
      .map((subsystem) => subsystem.name);
    return collectDependencies(manifest, base).filter((name, index, array) => array.indexOf(name) === index);
  }

  ensureSubsystemExists(manifest, requested);
  return collectDependencies(manifest, [requested]);
}

function resolveStopTargets(manifest, requested) {
  if (!requested) {
    return manifest.subsystems
      .filter((subsystem) => subsystem.always_on || subsystem.mode === "on-demand" || subsystem.mode === "stateless")
      .map((subsystem) => subsystem.name);
  }

  ensureSubsystemExists(manifest, requested);
  return collectDependents(manifest, [requested]);
}

function resolveRestartTargets(manifest, requested) {
  if (!requested) {
    return resolveStartTargets(manifest, null);
  }
  ensureSubsystemExists(manifest, requested);
  return collectDependencies(manifest, [requested]);
}

function collectDependencies(manifest, seeds) {
  const seen = new Set();
  const ordered = [];
  const walk = (name) => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    const subsystem = getSubsystem(manifest, name);
    for (const dependency of subsystem.depends_on || []) {
      walk(dependency);
    }
    ordered.push(name);
  };
  for (const seed of seeds) {
    walk(seed);
  }
  return ordered;
}

function collectDependents(manifest, seeds) {
  const reverse = new Map();
  for (const subsystem of manifest.subsystems) {
    for (const dependency of subsystem.depends_on || []) {
      if (!reverse.has(dependency)) {
        reverse.set(dependency, []);
      }
      reverse.get(dependency).push(subsystem.name);
    }
  }
  const seen = new Set();
  const ordered = [];
  const walk = (name) => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    ordered.push(name);
    for (const dependent of reverse.get(name) || []) {
      walk(dependent);
    }
  };
  for (const seed of seeds) {
    walk(seed);
  }
  return ordered;
}

function getSubsystem(manifest, name) {
  const subsystem = manifest.subsystems.find((entry) => entry.name === name);
  if (!subsystem) {
    throw new Error(`unknown subsystem: ${name}`);
  }
  return subsystem;
}

function ensureSubsystemExists(manifest, name) {
  getSubsystem(manifest, name);
}

function parseTargetArg(args) {
  if (args.length === 0 || args[0] === "--all") {
    return null;
  }
  if (args[0].startsWith("--")) {
    throw new Error(`unknown option: ${args[0]}`);
  }
  return args[0];
}

function parseLogsArgs(manifest, args) {
  let subsystem = null;
  let tail = DEFAULT_TAIL;
  let follow = false;

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === "--follow") {
      follow = true;
      continue;
    }
    if (token === "--tail") {
      const next = args[index + 1];
      if (!next || !/^\d+$/.test(next)) {
        throw new Error("--tail requires a numeric value");
      }
      tail = Number.parseInt(next, 10);
      index += 1;
      continue;
    }
    if (token.startsWith("--")) {
      throw new Error(`unknown option: ${token}`);
    }
    if (subsystem) {
      throw new Error("only one subsystem may be specified for logs");
    }
    ensureSubsystemExists(manifest, token);
    subsystem = token;
  }

  return { subsystem, tail, follow };
}

function printActionSummary(title, summary) {
  if (summary.length === 0) {
    return;
  }
  console.log(title);
  for (const item of summary) {
    console.log(`  ${item.name}: ${item.status} ${item.detail}`);
  }
}

function printStatusTable(rows) {
  const headers = ["SUBSYSTEM", "LAYER", "STATUS", "UPTIME", "LAST LOG LINE"];
  const widths = [
    Math.max(headers[0].length, ...rows.map((row) => row.subsystem.length)),
    Math.max(headers[1].length, ...rows.map((row) => row.layer.length)),
    Math.max(headers[2].length, ...rows.map((row) => row.status.length)),
    Math.max(headers[3].length, ...rows.map((row) => row.uptime.length))
  ];

  console.log(
    `${pad(headers[0], widths[0])}  ${pad(headers[1], widths[1])}  ${pad(headers[2], widths[2])}  ${pad(headers[3], widths[3])}  ${headers[4]}`
  );

  for (const row of rows) {
    console.log(
      `${pad(row.subsystem, widths[0])}  ${pad(row.layer, widths[1])}  ${pad(row.status, widths[2])}  ${pad(row.uptime, widths[3])}  ${row.lastLogLine}`
    );
  }
}

function printDoctorChecks(checks) {
  const width = Math.max("CHECK".length, ...checks.map((check) => check.name.length));
  console.log(`${pad("CHECK", width)}  RESULT  DETAIL`);
  for (const check of checks) {
    console.log(`${pad(check.name, width)}  ${pad(check.status, 6)}  ${check.detail}`);
  }
}

function runCheck(name, fn) {
  try {
    fn();
    return { name, status: "PASS", detail: "ok" };
  } catch (error) {
    return { name, status: "FAIL", detail: error.message };
  }
}

function makeActionResult(name, status, detail) {
  return { name, status, detail };
}

function lastLogLine(logPath) {
  const lines = readTailLines(logPath, 1);
  if (lines.length === 0) {
    return "(no log)";
  }
  return lines[lines.length - 1];
}

function readTailLines(logPath, count) {
  const resolved = platformPath(logPath);
  if (!fs.existsSync(resolved)) {
    return [];
  }
  const content = fs.readFileSync(resolved, "utf8");
  const lines = content.split(/\r?\n/).filter((line) => line.length > 0);
  return lines.slice(Math.max(0, lines.length - count));
}

async function followLogs(subsystems) {
  const positions = new Map();
  for (const subsystem of subsystems) {
    const resolved = platformPath(subsystem.log);
    positions.set(subsystem.name, fs.existsSync(resolved) ? fs.statSync(resolved).size : 0);
  }

  await new Promise(() => {
    setInterval(() => {
      for (const subsystem of subsystems) {
        const resolved = platformPath(subsystem.log);
        if (!fs.existsSync(resolved)) {
          continue;
        }
        const currentSize = fs.statSync(resolved).size;
        const previousSize = positions.get(subsystem.name) || 0;
        const start = currentSize < previousSize ? 0 : previousSize;
        if (currentSize === previousSize) {
          continue;
        }
        const fd = fs.openSync(resolved, "r");
        const buffer = Buffer.alloc(currentSize - start);
        fs.readSync(fd, buffer, 0, buffer.length, start);
        fs.closeSync(fd);
        positions.set(subsystem.name, currentSize);
        const chunk = buffer.toString("utf8").split(/\r?\n/).filter((line) => line.length > 0);
        for (const line of chunk) {
          if (subsystems.length === 1) {
            console.log(line);
          } else {
            console.log(`[${subsystem.name}] ${line}`);
          }
        }
      }
    }, 500);
  });
}

function getUptimeMs(manifest, subsystem, pid) {
  if (subsystem.mode !== "managed") {
    return null;
  }
  const pidPath = platformPath(pidFilePath(manifest, subsystem.name));
  if (pid && fs.existsSync(pidPath)) {
    return Date.now() - fs.statSync(pidPath).mtimeMs;
  }
  if (subsystem.healthcheck.kind === "file" && subsystem.healthcheck.path && fs.existsSync(platformPath(subsystem.healthcheck.path))) {
    return Date.now() - fs.statSync(platformPath(subsystem.healthcheck.path)).mtimeMs;
  }
  return null;
}

function formatUptime(ms) {
  if (ms == null || Number.isNaN(ms) || ms < 0) {
    return "--";
  }
  const minutes = Math.floor(ms / 60000);
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  const mins = minutes % 60;
  if (days > 0) {
    return `${days}d ${String(hours).padStart(2, "0")}h`;
  }
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, "0")}m`;
  }
  return `${mins}m`;
}

function formatAge(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function pad(value, width) {
  return String(value).padEnd(width, " ");
}

function platformPath(value) {
  return value.replace(/\//g, path.sep);
}

function toForwardSlashes(value) {
  return value.replace(/\\/g, "/");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function execPowerShell(command) {
  return execSync(`powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${command.replace(/"/g, '\\"')}"`, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function execShell(command) {
  return execSync(command, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function combinedError(error) {
  const stdout = error.stdout ? String(error.stdout).trim() : "";
  const stderr = error.stderr ? String(error.stderr).trim() : "";
  return [stdout, stderr, error.message].filter(Boolean).join(" | ");
}

function escapePowerShell(value) {
  return String(value).replace(/'/g, "''");
}
