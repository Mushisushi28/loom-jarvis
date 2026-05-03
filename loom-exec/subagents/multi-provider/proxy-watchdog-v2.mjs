#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import {
  ROOT_DIR,
  PROXY_STATE_PATH,
  loadConfig,
  readJsonFile,
  writeJsonFile
} from "./shared.mjs";

const VERSION = "1.1.0-bulletproof";
const config = loadConfig();
const proxyHost = config.proxy?.host || "127.0.0.1";
const proxyPort = Number(config.proxy?.port || 18765);
const healthUrl = `http://${proxyHost}:${proxyPort}/health`;
const ensureProxyPath = path.join(ROOT_DIR, "ensure-proxy.mjs");
const lockPath = path.join(ROOT_DIR, "proxy-watchdog.lock");
const logPath = path.join(ROOT_DIR, "proxy-watchdog.log");
const serverLogPath = path.join(ROOT_DIR, "server.log");
const statsPath = path.join(ROOT_DIR, "proxy-stats.json");
const wakeSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.wake");
const stopSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.stop");
const stopAllSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.stop-all");

const POLL_MS = 30_000;
const CONFIRMATION_DELAY_MS = 2_000;
const BACKOFF_MS = 120_000;
const RESTART_WINDOW_MS = 5 * 60 * 1000;
const MAX_RESTARTS_IN_WINDOW = 5;
const LOG_ROTATE_BYTES = 50 * 1024 * 1024;
const HEALTH_TIMEOUT_MS = 1_500;

let shouldExit = false;
let backoffUntil = 0;
let alertSentForCurrentBurst = false;

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

function defaultStats() {
  return {
    version: VERSION,
    restartHistory: [],
    restartsToday: 0,
    lastResetDate: todayString()
  };
}

function normalizeStats(raw) {
  const base = defaultStats();
  const stats = {
    ...base,
    ...(raw && typeof raw === "object" ? raw : {})
  };

  if (!Array.isArray(stats.restartHistory)) {
    stats.restartHistory = [];
  }

  if (stats.lastResetDate !== todayString()) {
    stats.restartsToday = 0;
    stats.restartHistory = [];
    stats.lastResetDate = todayString();
  }

  const cutoff = Date.now() - RESTART_WINDOW_MS;
  stats.restartHistory = stats.restartHistory.filter((value) => {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) && timestamp >= cutoff;
  });

  stats.restartsToday = Number.isFinite(Number(stats.restartsToday))
    ? Number(stats.restartsToday)
    : 0;
  stats.version = VERSION;
  return stats;
}

function loadStats() {
  const stats = normalizeStats(readJsonFile(statsPath, defaultStats()));
  writeJsonFile(statsPath, stats);
  return stats;
}

function saveStats(stats) {
  writeJsonFile(statsPath, normalizeStats(stats));
}

function log(message, extra = null) {
  const line = [
    new Date().toISOString(),
    `pid=${process.pid}`,
    `version=${VERSION}`,
    message,
    extra ? JSON.stringify(extra) : ""
  ].filter(Boolean).join(" | ");
  fs.appendFileSync(logPath, `${line}\n`, "utf8");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeUnlink(filePath) {
  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function processExists(pid) {
  if (!pid || Number.isNaN(Number(pid))) {
    return false;
  }
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

function readLock() {
  try {
    const raw = fs.readFileSync(lockPath, "utf8").trim();
    if (!raw) {
      return null;
    }
    if (/^\d+$/.test(raw)) {
      return { pid: Number(raw), startedAt: null, version: null };
    }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function claimLock() {
  const payload = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    version: VERSION
  };

  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const handle = fs.openSync(lockPath, "wx");
      fs.writeFileSync(handle, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
      fs.closeSync(handle);
      return true;
    } catch (error) {
      if (error?.code !== "EEXIST") {
        throw error;
      }

      const existing = readLock();
      if (existing?.pid && processExists(existing.pid) && Number(existing.pid) !== process.pid) {
        return false;
      }

      safeUnlink(lockPath);
      await sleep(100 + Math.floor(Math.random() * 200));
    }
  }

  return false;
}

function cleanupLock() {
  const lock = readLock();
  if (lock?.pid && Number(lock.pid) === process.pid) {
    safeUnlink(lockPath);
  }
}

async function fetchHealth(timeoutMs = HEALTH_TIMEOUT_MS) {
  try {
    const response = await fetch(healthUrl, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      body,
      text
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: null,
      text: "",
      error: error?.message || String(error)
    };
  }
}

async function isHealthy(timeoutMs = HEALTH_TIMEOUT_MS) {
  const health = await fetchHealth(timeoutMs);
  return health.ok;
}

async function waitForHealthy(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isHealthy()) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

function runPowerShell(script, timeoutMs = 10_000) {
  return spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true
  });
}

function parsePidList(rawText) {
  return [...new Set(String(rawText || "")
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0))];
}

function getListeningPidsFromGetNetTcpConnection(port) {
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -ExpandProperty OwningProcess`
  ].join("; ");
  const result = runPowerShell(script);
  if (result.status !== 0 && !result.stdout) {
    return [];
  }
  return parsePidList(result.stdout);
}

function getListeningPidsFromNetstat(port) {
  const result = spawnSync("netstat.exe", ["-ano", "-p", "tcp"], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true
  });

  if (result.error) {
    return [];
  }

  const matches = [];
  for (const line of String(result.stdout || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.includes(`:${port}`) || !trimmed.includes("LISTENING")) {
      continue;
    }
    const parts = trimmed.split(/\s+/);
    const pid = Number(parts.at(-1));
    if (Number.isInteger(pid) && pid > 0) {
      matches.push(pid);
    }
  }
  return [...new Set(matches)];
}

function getListeningPids(port) {
  const byCommand = getListeningPidsFromGetNetTcpConnection(port);
  if (byCommand.length > 0) {
    return byCommand;
  }
  return getListeningPidsFromNetstat(port);
}

function readProxyState() {
  return readJsonFile(PROXY_STATE_PATH, {});
}

function killPid(pid, reason) {
  try {
    process.kill(Number(pid), "SIGTERM");
  } catch (error) {
    log("process_kill_error", {
      pid,
      reason,
      message: error?.message || String(error)
    });
  }

  if (!processExists(pid)) {
    log("process_kill", { pid, reason, method: "process.kill" });
    return true;
  }

  const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true
  });

  log("taskkill", {
    pid,
    reason,
    status: result.status,
    signal: result.signal || null,
    error: result.error?.message || null,
    stdout: String(result.stdout || "").trim(),
    stderr: String(result.stderr || "").trim()
  });

  return result.status === 0 || !processExists(pid);
}

function stopProxyProcesses(reason) {
  const pids = new Set(getListeningPids(proxyPort));
  const state = readProxyState();
  if (state?.pid && processExists(state.pid)) {
    pids.add(Number(state.pid));
  }

  for (const pid of pids) {
    if (pid !== process.pid) {
      killPid(pid, reason);
    }
  }
}

function rotateLogFile(filePath) {
  try {
    const stats = fs.statSync(filePath);
    if (stats.size < LOG_ROTATE_BYTES) {
      return;
    }

    const oldPath = `${filePath}.old`;
    safeUnlink(oldPath);
    fs.renameSync(filePath, oldPath);
    fs.writeFileSync(filePath, "", "utf8");
    log("log_rotated", {
      file: path.basename(filePath),
      bytes: stats.size
    });
  } catch (error) {
    if (error?.code !== "ENOENT") {
      log("log_rotation_skipped", {
        file: path.basename(filePath),
        code: error?.code || "UNKNOWN",
        message: error?.message || String(error)
      });
    }
  }
}

function rotateLogsIfNeeded() {
  rotateLogFile(serverLogPath);
  rotateLogFile(logPath);
}

function loadClaudeSettingsEnv() {
  const settingsPath = path.join(process.env.USERPROFILE || "C:/Users/isaac", ".claude", "settings.json");
  try {
    const raw = fs.readFileSync(settingsPath, "utf8").replace(/^\uFEFF+/, "");
    const settings = JSON.parse(raw);
    return settings?.env && typeof settings.env === "object" ? settings.env : {};
  } catch {
    return {};
  }
}

async function sendTelegramAlertIfConfigured(text) {
  const env = loadClaudeSettingsEnv();
  const botToken = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    return false;
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        chat_id: chatId,
        text
      }),
      signal: AbortSignal.timeout(10_000)
    });

    log("telegram_alert", {
      configured: true,
      ok: response.ok,
      status: response.status
    });
    return response.ok;
  } catch (error) {
    log("telegram_alert_error", {
      configured: true,
      message: error?.message || String(error)
    });
    return false;
  }
}

function resetRestartWindow() {
  const stats = loadStats();
  if (stats.restartHistory.length > 0) {
    stats.restartHistory = [];
    saveStats(stats);
    log("restart_window_reset");
  }
  backoffUntil = 0;
  alertSentForCurrentBurst = false;
}

async function registerRestartEvent(startedAt) {
  const stats = loadStats();
  stats.restartHistory.push(startedAt || new Date().toISOString());
  stats.restartsToday += 1;
  saveStats(stats);

  const normalized = loadStats();
  if (normalized.restartHistory.length >= MAX_RESTARTS_IN_WINDOW) {
    backoffUntil = Date.now() + BACKOFF_MS;
    log("restart_backoff_enabled", {
      restartCount: normalized.restartHistory.length,
      backoffUntil: new Date(backoffUntil).toISOString()
    });

    if (!alertSentForCurrentBurst) {
      await sendTelegramAlertIfConfigured("LoomProxy: 5 restarts in 5min, backing off");
      alertSentForCurrentBurst = true;
    }
  }
}

function runEnsureProxy() {
  const script = [
    `$process = Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}'`,
    `-ArgumentList @('${ensureProxyPath.replace(/'/g, "''")}')`,
    `-WorkingDirectory '${ROOT_DIR.replace(/'/g, "''")}'`,
    "-WindowStyle Hidden -PassThru -Wait;",
    "exit $process.ExitCode"
  ].join(" ");

  return spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true
  });
}

async function spawnFreshProxy(reason) {
  const beforeState = readProxyState();
  stopProxyProcesses(reason);

  const result = runEnsureProxy();
  log("ensure_proxy_result", {
    reason,
    status: result.status,
    signal: result.signal || null,
    error: result.error?.message || null,
    stdout: String(result.stdout || "").trim(),
    stderr: String(result.stderr || "").trim()
  });

  if (result.status !== 0) {
    return false;
  }

  const recovered = await waitForHealthy(15_000);
  if (!recovered) {
    log("proxy_recovery_failed", { reason });
    return false;
  }

  const afterState = readProxyState();
  const changed = afterState?.pid && (
    Number(afterState.pid) !== Number(beforeState?.pid)
    || String(afterState.startedAt || "") !== String(beforeState?.startedAt || "")
  );

  if (changed) {
    await registerRestartEvent(afterState.startedAt);
  }

  log("proxy_recovered", {
    reason,
    beforePid: beforeState?.pid || null,
    afterPid: afterState?.pid || null
  });
  return true;
}

async function restartProxyIfAllowed(reason) {
  if (Date.now() < backoffUntil) {
    log("restart_deferred_backoff", {
      reason,
      backoffUntil: new Date(backoffUntil).toISOString()
    });
    return false;
  }
  return spawnFreshProxy(reason);
}

function consumeSentinel(filePath) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  safeUnlink(filePath);
  return true;
}

async function handleStopAllSentinel() {
  if (!consumeSentinel(stopAllSentinelPath)) {
    return false;
  }

  log("stop_all_requested");
  stopProxyProcesses("manual stop-all sentinel");
  shouldExit = true;
  return true;
}

async function handleRestartSentinel() {
  if (!consumeSentinel(stopSentinelPath)) {
    return false;
  }

  log("restart_requested");
  await restartProxyIfAllowed("manual restart sentinel");
  return true;
}

async function handleWakeSentinel() {
  if (!consumeSentinel(wakeSentinelPath)) {
    return false;
  }

  const healthy = await isHealthy(500);
  log("wake_requested", { healthy });
  if (!healthy) {
    await restartProxyIfAllowed("wake sentinel");
  }
  return true;
}

async function handlePollBoundary() {
  const firstProbe = await fetchHealth();
  if (firstProbe.ok) {
    resetRestartWindow();
    return;
  }

  log("health_probe_failed", firstProbe.error ? { error: firstProbe.error } : { status: firstProbe.status, body: firstProbe.text });

  for (let attempt = 2; attempt <= 3; attempt += 1) {
    await sleep(CONFIRMATION_DELAY_MS);
    const probe = await fetchHealth();
    if (probe.ok) {
      log("health_probe_recovered_before_restart", { attempt });
      resetRestartWindow();
      return;
    }
    log("health_probe_failed", probe.error ? { attempt, error: probe.error } : { attempt, status: probe.status, body: probe.text });
  }

  await restartProxyIfAllowed("three consecutive health failures");
}

function installSignalHandlers() {
  const exitHandler = (signal) => {
    log("watchdog_exit_signal", { signal });
    shouldExit = true;
  };

  process.on("SIGINT", exitHandler);
  process.on("SIGTERM", exitHandler);
  process.on("exit", cleanupLock);
}

async function main() {
  loadStats();

  const lockClaimed = await claimLock();
  if (!lockClaimed) {
    process.exit(0);
  }

  installSignalHandlers();
  log("watchdog_started", { healthUrl, port: proxyPort });

  let nextPollAt = Date.now();

  while (!shouldExit) {
    rotateLogsIfNeeded();

    if (await handleStopAllSentinel()) {
      break;
    }

    await handleRestartSentinel();
    await handleWakeSentinel();

    if (Date.now() >= nextPollAt) {
      await handlePollBoundary();
      nextPollAt = Date.now() + POLL_MS;
    }

    await sleep(1_000);
  }

  cleanupLock();
}

main().catch((error) => {
  log("watchdog_fatal", {
    message: error?.message || String(error),
    stack: error?.stack || null
  });
  cleanupLock();
  process.exit(1);
});
