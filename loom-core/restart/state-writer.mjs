import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ACTIVE_STATUSES = new Set(["running", "queued"]);
const LOCK_TTL_MS = 30_000;
const SNAPSHOT_WINDOW_MS = 30_000;

function asWindowsPath(value) {
  return value.replace(/\//g, "\\");
}

export function resolveRestartPaths(overrides = {}) {
  const restartRoot = asWindowsPath(
    overrides.restartRoot ||
      process.env.LOOM_RESTART_ROOT ||
      "C:\\Users\\isaac\\.loom\\loom-core\\restart"
  );
  const stateDir = asWindowsPath(overrides.stateDir || path.win32.join(restartRoot, "state"));
  const ledgerPath = asWindowsPath(
    overrides.ledgerPath || process.env.LOOM_RESTART_LEDGER_PATH || path.win32.join(stateDir, "jobs.jsonl")
  );
  const sentinelPath = asWindowsPath(
    overrides.sentinelPath ||
      process.env.LOOM_RESTART_SENTINEL_PATH ||
      path.win32.join(stateDir, "soft-restart.flag")
  );
  const lockPath = asWindowsPath(
    overrides.lockPath || process.env.LOOM_RESTART_LOCK_PATH || path.win32.join(stateDir, "jobs.lock")
  );
  const jobsDir = asWindowsPath(
    overrides.jobsDir ||
      process.env.CLAUDE_MULTI_PROVIDER_JOBS_DIR ||
      process.env.LOOM_RESTART_JOBS_DIR ||
      "C:\\Users\\isaac\\.claude\\multi-provider\\jobs"
  );
  const restartDir = asWindowsPath(
    overrides.restartDir ||
      process.env.CLAUDE_RESTART_DIR ||
      process.env.LOOM_RESTART_SUPERVISOR_DIR ||
      "C:\\Users\\isaac\\.claude\\restart"
  );
  const supervisorLockPath = asWindowsPath(
    overrides.supervisorLockPath ||
      process.env.LOOM_RESTART_SUPERVISOR_LOCK ||
      path.win32.join(restartDir, "jarvis-supervisor.lock")
  );
  const heartbeatPath = asWindowsPath(
    overrides.heartbeatPath ||
      process.env.LOOM_RESTART_HEARTBEAT_PATH ||
      path.win32.join(restartDir, "heartbeat.log")
  );
  const projectsRoot = asWindowsPath(
    overrides.projectsRoot ||
      process.env.LOOM_RESTART_PROJECTS_ROOT ||
      "C:\\Users\\isaac\\.claude\\projects\\C--Users-isaac"
  );
  return {
    restartRoot,
    stateDir,
    ledgerPath,
    sentinelPath,
    lockPath,
    jobsDir,
    restartDir,
    supervisorLockPath,
    heartbeatPath,
    projectsRoot
  };
}

function ensureStateDir(paths) {
  fs.mkdirSync(paths.stateDir, { recursive: true });
  if (!fs.existsSync(paths.ledgerPath)) {
    fs.writeFileSync(paths.ledgerPath, "", "utf8");
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readMetaDescription(filePath) {
  try {
    const parsed = readJson(filePath);
    return typeof parsed.description === "string" ? parsed.description : "";
  } catch {
    return "";
  }
}

function readLedgerRows(paths = resolveRestartPaths()) {
  ensureStateDir(paths);
  const raw = fs.readFileSync(paths.ledgerPath, "utf8");
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function acquireLock(paths) {
  ensureStateDir(paths);
  try {
    const handle = fs.openSync(paths.lockPath, "wx");
    fs.writeFileSync(
      handle,
      JSON.stringify({ pid: process.pid, ts: new Date().toISOString(), host: os.hostname() }),
      "utf8"
    );
    return {
      release() {
        try {
          fs.closeSync(handle);
        } catch {}
        try {
          fs.unlinkSync(paths.lockPath);
        } catch {}
      }
    };
  } catch (error) {
    if (error?.code !== "EEXIST") {
      throw error;
    }
  }

  try {
    const stat = fs.statSync(paths.lockPath);
    if (Date.now() - stat.mtimeMs > LOCK_TTL_MS) {
      fs.unlinkSync(paths.lockPath);
      return acquireLock(paths);
    }
  } catch {}

  return null;
}

function writeLedgerRows(paths, rows) {
  ensureStateDir(paths);
  const tempPath = `${paths.ledgerPath}.${process.pid}.tmp`;
  const text = rows.map((row) => JSON.stringify(row)).join("\n");
  fs.writeFileSync(tempPath, text ? `${text}\n` : "", "utf8");
  fs.renameSync(tempPath, paths.ledgerPath);
}

function appendEventsInternal(paths, events) {
  if (!events.length) {
    return { appended: 0, skipped: false };
  }
  const lock = acquireLock(paths);
  if (!lock) {
    return { appended: 0, skipped: true, reason: "lock-conflict" };
  }
  try {
    const rows = readLedgerRows(paths);
    rows.push(...events);
    writeLedgerRows(paths, rows);
    return { appended: events.length, skipped: false };
  } finally {
    lock.release();
  }
}

function parseIso(value) {
  const ts = Date.parse(value || "");
  return Number.isFinite(ts) ? ts : 0;
}

function findLatestBatchTs(rows) {
  let best = "";
  let bestValue = 0;
  for (const row of rows) {
    const batchTs = row?.meta?.batchTs || row?.ts || "";
    if (row?.eventType !== "active-snapshot" && row?.eventType !== "orphan-marker") {
      continue;
    }
    const value = parseIso(batchTs);
    if (value >= bestValue) {
      best = batchTs;
      bestValue = value;
    }
  }
  return best;
}

function findRecentBatchTs(rows, windowMs = SNAPSHOT_WINDOW_MS) {
  const latest = findLatestBatchTs(rows);
  if (!latest) {
    return "";
  }
  return Date.now() - parseIso(latest) <= windowMs ? latest : "";
}

function collectBatchItems(rows, batchTs) {
  const jobs = [];
  const orphanAgents = [];
  for (const row of rows) {
    const rowBatchTs = row?.meta?.batchTs || row?.ts || "";
    if (rowBatchTs !== batchTs) {
      continue;
    }
    if (row.eventType === "active-snapshot") {
      jobs.push(row);
    } else if (row.eventType === "orphan-marker") {
      orphanAgents.push(row);
    }
  }
  return { jobs, orphanAgents };
}

function listActiveJobFiles(jobsDir) {
  if (!fs.existsSync(jobsDir)) {
    return [];
  }
  return fs
    .readdirSync(jobsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^mpjob_.*\.json$/i.test(entry.name))
    .map((entry) => path.win32.join(jobsDir, entry.name))
    .sort();
}

export function appendLedgerEvent(event, overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  const normalized = {
    ts: event.ts || new Date().toISOString(),
    eventType: event.eventType,
    jobId: event.jobId,
    source: event.source || "loom-restart",
    status: event.status || "unknown",
    meta: event.meta || {}
  };
  return appendEventsInternal(paths, [normalized]);
}

export function appendLedgerEvents(events, overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  return appendEventsInternal(
    paths,
    events.map((event) => ({
      ts: event.ts || new Date().toISOString(),
      eventType: event.eventType,
      jobId: event.jobId,
      source: event.source || "loom-restart",
      status: event.status || "unknown",
      meta: event.meta || {}
    }))
  );
}

export function snapshotActiveJobs(overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  ensureStateDir(paths);
  const rows = readLedgerRows(paths);
  const recentBatchTs = overrides.batchTs || findRecentBatchTs(rows);
  if (recentBatchTs && !overrides.force) {
    const current = collectBatchItems(rows, recentBatchTs);
    return {
      batchTs: recentBatchTs,
      jobIds: current.jobs.map((row) => row.jobId),
      skipped: true,
      reason: "recent-snapshot"
    };
  }

  const batchTs = overrides.batchTs || new Date().toISOString();
  const events = [];
  const jobIds = [];
  for (const jobPath of listActiveJobFiles(paths.jobsDir)) {
    try {
      const job = readJson(jobPath);
      const status = String(job.status || "").toLowerCase();
      if (!ACTIVE_STATUSES.has(status)) {
        continue;
      }
      jobIds.push(job.id);
      events.push({
        ts: batchTs,
        eventType: "active-snapshot",
        jobId: job.id,
        source: "mp-job",
        status,
        meta: {
          batchTs,
          jobPath,
          model: job.model || "",
          cwd: job.cwd || "",
          promptPreview: job.promptPreview || "",
          createdAt: job.createdAt || "",
          startedAt: job.startedAt || "",
          completedAt: job.completedAt || "",
          exitCode: job.exitCode ?? null
        }
      });
    } catch {}
  }

  const appendResult = appendEventsInternal(paths, events);
  return {
    batchTs,
    jobIds,
    skipped: appendResult.skipped || false,
    reason: appendResult.reason || ""
  };
}

export function snapshotOrphanAgents(sessionDir, overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  ensureStateDir(paths);
  const rows = readLedgerRows(paths);
  const batchTs =
    overrides.batchTs ||
    process.env.LOOM_RESTART_BATCH_TS ||
    findRecentBatchTs(rows) ||
    new Date().toISOString();

  const activeBatch = collectBatchItems(rows, batchTs);
  if (activeBatch.orphanAgents.length > 0 && !overrides.force) {
    return {
      batchTs,
      orphanAgentIds: activeBatch.orphanAgents.map((row) => row.jobId),
      skipped: true,
      reason: "recent-orphan-snapshot"
    };
  }

  const subagentsDir = path.win32.join(sessionDir, "subagents");
  if (!fs.existsSync(subagentsDir)) {
    return {
      batchTs,
      orphanAgentIds: [],
      skipped: false
    };
  }

  const orphanAgentIds = [];
  const events = [];
  for (const entry of fs.readdirSync(subagentsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^agent-.*\.meta\.json$/i.test(entry.name)) {
      continue;
    }
    const metaPath = path.win32.join(subagentsDir, entry.name);
    const agentId = entry.name.replace(/\.meta\.json$/i, "");
    orphanAgentIds.push(agentId);
    events.push({
      ts: new Date().toISOString(),
      eventType: "orphan-marker",
      jobId: agentId,
      source: "bare-agent",
      status: "orphaned",
      meta: {
        batchTs,
        sessionDir,
        metaPath,
        transcriptPath: path.win32.join(subagentsDir, `${agentId}.jsonl`),
        description: readMetaDescription(metaPath)
      }
    });
  }

  const appendResult = appendEventsInternal(paths, events);
  return {
    batchTs,
    orphanAgentIds,
    skipped: appendResult.skipped || false,
    reason: appendResult.reason || ""
  };
}

export function markRecoveryInjected(jobId, ts = new Date().toISOString(), overrides = {}) {
  return appendLedgerEvent(
    {
      ts,
      eventType: "recovery-injection-sent",
      jobId,
      source: "loom-soft-restart-recover",
      status: "sent",
      meta: {}
    },
    overrides
  );
}

export function getPendingRecoveries(sinceTs, overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  const rows = readLedgerRows(paths);
  const latestBatchTs = findLatestBatchTs(rows);
  if (!latestBatchTs) {
    return { batchTs: "", jobs: [], orphanAgents: [] };
  }
  if (sinceTs && parseIso(latestBatchTs) < parseIso(sinceTs)) {
    return { batchTs: latestBatchTs, jobs: [], orphanAgents: [] };
  }

  const injectedAfter = new Set(
    rows
      .filter((row) => row.eventType === "recovery-injection-sent" && (!sinceTs || parseIso(row.ts) >= parseIso(sinceTs)))
      .map((row) => row.jobId)
  );
  const batch = collectBatchItems(rows, latestBatchTs);
  return {
    batchTs: latestBatchTs,
    jobs: batch.jobs.filter((row) => !injectedAfter.has(row.jobId)),
    orphanAgents: batch.orphanAgents.filter((row) => !injectedAfter.has(row.jobId))
  };
}

export function readLatestSnapshot(overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  const rows = readLedgerRows(paths);
  const batchTs = findLatestBatchTs(rows);
  if (!batchTs) {
    return {
      batchTs: "",
      jobIds: [],
      orphanAgentIds: [],
      jobs: [],
      orphanAgents: []
    };
  }
  const batch = collectBatchItems(rows, batchTs);
  return {
    batchTs,
    jobIds: batch.jobs.map((row) => row.jobId),
    orphanAgentIds: batch.orphanAgents.map((row) => row.jobId),
    jobs: batch.jobs,
    orphanAgents: batch.orphanAgents
  };
}

export function readLedger(overrides = {}) {
  const paths = resolveRestartPaths(overrides);
  return readLedgerRows(paths);
}
