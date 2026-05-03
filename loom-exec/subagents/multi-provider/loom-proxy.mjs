#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import {
  ROOT_DIR,
  PROXY_STATE_PATH,
  loadConfig,
  readJsonFile
} from "./shared.mjs";

const config = loadConfig();
const proxyHost = config.proxy?.host || "127.0.0.1";
const proxyPort = Number(config.proxy?.port || 18765);
const healthUrl = `http://${proxyHost}:${proxyPort}/health`;
const logPath = path.join(ROOT_DIR, "proxy-watchdog.log");
const serverLogPath = path.join(ROOT_DIR, "server.log");
const lockPath = path.join(ROOT_DIR, "proxy-watchdog.lock");
const stopSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.stop");
const stopAllSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.stop-all");
const wakeSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.wake");
const taskName = "LoomProxyWatchdog";

function usage() {
  console.error("Usage: loom-proxy <status|logs|restart|stop>");
  process.exit(1);
}

function readLock() {
  try {
    const raw = fs.readFileSync(lockPath, "utf8").trim();
    if (/^\d+$/.test(raw)) {
      return { pid: Number(raw) };
    }
    return JSON.parse(raw);
  } catch {
    return null;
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

function tailLines(filePath, count) {
  try {
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    return lines.slice(-count);
  } catch {
    return [];
  }
}

function runPowerShell(script, timeoutMs = 15_000) {
  return spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true
  });
}

function getScheduledTaskState() {
  const script = `(Get-ScheduledTask -TaskName '${taskName}' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty State)`;
  const result = runPowerShell(script);
  const state = String(result.stdout || "").trim();
  return state || "Missing";
}

async function fetchHealth(timeoutMs = 1_500) {
  try {
    const response = await fetch(healthUrl, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      body: text ? JSON.parse(text) : null
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: null,
      error: error?.message || String(error)
    };
  }
}

function printLogs(count) {
  console.log(`== proxy-watchdog.log (last ${count}) ==`);
  for (const line of tailLines(logPath, count)) {
    console.log(line);
  }
  console.log(`== server.log (last ${count}) ==`);
  for (const line of tailLines(serverLogPath, count)) {
    console.log(line);
  }
}

async function statusCommand() {
  const health = await fetchHealth();
  const taskState = getScheduledTaskState();
  const state = readJsonFile(PROXY_STATE_PATH, {});
  console.log("HEALTH_JSON");
  console.log(JSON.stringify(health.body ?? {
    ok: false,
    status: health.status,
    error: health.error || "unhealthy"
  }));
  console.log(`TASK_STATE ${taskState}`);
  console.log(`WATCHDOG_PID ${readLock()?.pid || "none"}`);
  console.log(`WATCHDOG_ALIVE ${processExists(readLock()?.pid) ? "yes" : "no"}`);
  console.log(`PROXY_STATE ${JSON.stringify(state)}`);
  console.log("WATCHDOG_LOG_TAIL");
  for (const line of tailLines(logPath, 5)) {
    console.log(line);
  }

  if (!health.ok) {
    process.exit(1);
  }
}

async function waitForHealthyChange(previousPid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const health = await fetchHealth(750);
    if (health.ok) {
      const currentPid = Number(health.body?.pid || 0);
      if (!previousPid || (currentPid && currentPid !== previousPid)) {
        return health.body;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

async function restartCommand() {
  const beforeHealth = await fetchHealth();
  const beforePid = Number(beforeHealth.body?.pid || readJsonFile(PROXY_STATE_PATH, {}).pid || 0);
  fs.writeFileSync(stopSentinelPath, `${new Date().toISOString()}\n`, "utf8");

  const afterHealth = await waitForHealthyChange(beforePid, 25_000);
  if (!afterHealth) {
    console.error("Restart timed out.");
    process.exit(1);
  }

  console.log(JSON.stringify(afterHealth));
}

async function stopCommand() {
  fs.writeFileSync(stopAllSentinelPath, `${new Date().toISOString()}\n`, "utf8");
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    const watchdog = readLock();
    const watchdogAlive = processExists(watchdog?.pid);
    const proxyPid = Number(readJsonFile(PROXY_STATE_PATH, {}).pid || 0);
    const proxyAlive = processExists(proxyPid);
    if (!watchdogAlive && !proxyAlive) {
      console.log("stopped");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const watchdog = readLock();
  if (watchdog?.pid && processExists(watchdog.pid)) {
    spawnSync("taskkill.exe", ["/PID", String(watchdog.pid), "/T", "/F"], {
      cwd: ROOT_DIR,
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true
    });
  }

  const proxyPid = Number(readJsonFile(PROXY_STATE_PATH, {}).pid || 0);
  if (proxyPid && processExists(proxyPid)) {
    spawnSync("taskkill.exe", ["/PID", String(proxyPid), "/T", "/F"], {
      cwd: ROOT_DIR,
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true
    });
  }

  console.log("stopped");
}

const command = process.argv[2];
if (!command) {
  usage();
}

switch (command) {
  case "status":
    await statusCommand();
    break;
  case "logs":
    printLogs(50);
    break;
  case "restart":
    await restartCommand();
    break;
  case "stop":
    await stopCommand();
    break;
  default:
    usage();
}
