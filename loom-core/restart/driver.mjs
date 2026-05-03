import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  readLatestSnapshot,
  resolveRestartPaths,
  snapshotActiveJobs,
  snapshotOrphanAgents
} from "./state-writer.mjs";

function parseArgs(argv) {
  const flags = new Set(argv);
  return {
    dryRun: flags.has("--dry-run"),
    mode: flags.has("--dry-run") ? "dry-run" : "soft"
  };
}

function isLiveProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid(filePath) {
  try {
    return Number.parseInt(fs.readFileSync(filePath, "utf8").trim(), 10);
  } catch {
    return 0;
  }
}

function resolveParentPid(paths) {
  const lockedPid = readPid(paths.supervisorLockPath);
  if (lockedPid > 0) {
    return lockedPid;
  }
  return process.ppid;
}

function isProjectSessionDirectory(fullPath) {
  const base = path.win32.basename(fullPath);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(base);
}

function resolveSessionDir(paths, overrideSessionDir = "") {
  const candidates = [
    overrideSessionDir,
    process.env.CLAUDE_SESSION_DIR,
    process.env.CLAUDE_PROJECT_DIR,
    process.env.LOOM_RESTART_SESSION_DIR
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(path.win32.join(candidate, "subagents"))) {
        return candidate;
      }
    } catch {}
  }

  if (!fs.existsSync(paths.projectsRoot)) {
    return "";
  }

  const ranked = fs
    .readdirSync(paths.projectsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.win32.join(paths.projectsRoot, entry.name))
    .filter((fullPath) => isProjectSessionDirectory(fullPath) && fs.existsSync(path.win32.join(fullPath, "subagents")))
    .map((fullPath) => ({
      fullPath,
      mtimeMs: fs.statSync(path.win32.join(fullPath, "subagents")).mtimeMs
    }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  return ranked[0]?.fullPath || "";
}

function writeSentinel(paths, pid) {
  fs.mkdirSync(paths.stateDir, { recursive: true });
  fs.writeFileSync(paths.sentinelPath, `${pid}\n`, "utf8");
}

function spawnSoftRestart(paths) {
  const child = spawn("cmd.exe", ["/c", paths.jarvisCmdPath, "--soft"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.unref();
}

export async function runDriver(options = {}) {
  const parsed = parseArgs(options.argv || process.argv.slice(2));
  const dryRun = options.dryRun ?? parsed.dryRun;
  const mode = options.mode || parsed.mode || "soft";
  const paths = {
    ...resolveRestartPaths(options),
    jarvisCmdPath:
      options.jarvisCmdPath ||
      process.env.LOOM_RESTART_JARVIS_CMD ||
      "C:\\Users\\isaac\\.local\\bin\\jarvis.cmd"
  };

  const parentPid = resolveParentPid(paths);
  const currentSentinelPid = readPid(paths.sentinelPath);
  if (isLiveProcess(currentSentinelPid)) {
    const latest = readLatestSnapshot(paths);
    return {
      sentinelPath: paths.sentinelPath,
      ledgerPath: paths.ledgerPath,
      mpJobsCount: latest.jobIds.length,
      orphanAgentsCount: latest.orphanAgentIds.length,
      dryRun,
      mode
    };
  }

  const sessionDir = resolveSessionDir(paths, options.sessionDir || "");
  const activeResult = snapshotActiveJobs(paths);
  const orphanResult = sessionDir
    ? snapshotOrphanAgents(sessionDir, { ...paths, batchTs: activeResult.batchTs })
    : { orphanAgentIds: [], skipped: false };

  if (!isLiveProcess(parentPid)) {
    throw new Error(`Unable to resolve a live parent PID from ${paths.supervisorLockPath}`);
  }

  writeSentinel(paths, parentPid);

  if (mode === "soft" && !dryRun) {
    spawnSoftRestart(paths);
  }

  return {
    sentinelPath: paths.sentinelPath,
    ledgerPath: paths.ledgerPath,
    mpJobsCount: activeResult.jobIds.length,
    orphanAgentsCount: orphanResult.orphanAgentIds.length,
    dryRun,
    mode
  };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  try {
    const result = await runDriver();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
