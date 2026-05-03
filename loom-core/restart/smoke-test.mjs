import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runDriver } from "./driver.mjs";
import { runRecoveryHook } from "file:///C:/Users/isaac/.claude/hooks/loom-soft-restart-recover.mjs";
import { readLatestSnapshot, readLedger, resolveRestartPaths } from "./state-writer.mjs";

function fail(message) {
  throw new Error(message);
}

function assert(condition, message) {
  if (!condition) {
    fail(message);
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.win32.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function countMatches(text, pattern) {
  return (text.match(pattern) || []).length;
}

function makeTempLayout() {
  const root = fs.mkdtempSync(path.win32.join(os.tmpdir(), "loom-soft-restart-"));
  const restartRoot = path.win32.join(root, "restart");
  const jobsDir = path.win32.join(root, "jobs");
  const supervisorDir = path.win32.join(root, "claude-restart");
  const projectsRoot = path.win32.join(root, "projects");
  const sessionDir = path.win32.join(projectsRoot, "11111111-1111-1111-1111-111111111111");
  const subagentsDir = path.win32.join(sessionDir, "subagents");
  fs.mkdirSync(path.win32.join(restartRoot, "state"), { recursive: true });
  fs.mkdirSync(jobsDir, { recursive: true });
  fs.mkdirSync(supervisorDir, { recursive: true });
  fs.mkdirSync(subagentsDir, { recursive: true });
  return { root, restartRoot, jobsDir, supervisorDir, projectsRoot, sessionDir, subagentsDir };
}

async function main() {
  const diagnostics = [];
  const layout = makeTempLayout();
  const paths = resolveRestartPaths({
    restartRoot: layout.restartRoot,
    jobsDir: layout.jobsDir,
    restartDir: layout.supervisorDir,
    supervisorLockPath: path.win32.join(layout.supervisorDir, "jarvis-supervisor.lock"),
    projectsRoot: layout.projectsRoot
  });

  fs.writeFileSync(paths.supervisorLockPath, `${process.pid}\n`, "utf8");
  writeJson(path.win32.join(layout.jobsDir, "mpjob_test01.json"), {
    id: "mpjob_test01",
    model: "openai/gpt-5.4",
    cwd: "C:\\Users\\isaac",
    prompt: "test 1",
    promptPreview: "test 1",
    status: "running",
    createdAt: new Date().toISOString()
  });
  writeJson(path.win32.join(layout.jobsDir, "mpjob_test02.json"), {
    id: "mpjob_test02",
    model: "zai/glm-5-turbo",
    cwd: "C:\\Users\\isaac",
    prompt: "test 2",
    promptPreview: "test 2",
    status: "running",
    createdAt: new Date().toISOString()
  });
  writeJson(path.win32.join(layout.subagentsDir, "agent-orphan-01.meta.json"), {
    agentType: "general-purpose",
    description: "orphan smoke test agent"
  });

  const first = await runDriver({
    dryRun: true,
    mode: "dry-run",
    sessionDir: layout.sessionDir,
    restartRoot: layout.restartRoot,
    jobsDir: layout.jobsDir,
    restartDir: layout.supervisorDir,
    supervisorLockPath: paths.supervisorLockPath,
    projectsRoot: layout.projectsRoot
  });
  diagnostics.push(`FIRST_DRIVER=${JSON.stringify(first)}`);

  const sentinelPid = Number.parseInt(fs.readFileSync(paths.sentinelPath, "utf8").trim(), 10);
  assert(Number.isInteger(sentinelPid) && sentinelPid > 0, "sentinel PID missing");
  process.kill(sentinelPid, 0);
  diagnostics.push(`SENTINEL_PID=${sentinelPid}`);

  const ledgerRowsAfterFirst = readLedger(paths);
  const activeSnapshotCount = ledgerRowsAfterFirst.filter((row) => row.eventType === "active-snapshot").length;
  assert(activeSnapshotCount === 2, `expected 2 active-snapshot events, got ${activeSnapshotCount}`);
  diagnostics.push(`ACTIVE_SNAPSHOT_COUNT_1=${activeSnapshotCount}`);

  const second = await runDriver({
    dryRun: true,
    mode: "dry-run",
    sessionDir: layout.sessionDir,
    restartRoot: layout.restartRoot,
    jobsDir: layout.jobsDir,
    restartDir: layout.supervisorDir,
    supervisorLockPath: paths.supervisorLockPath,
    projectsRoot: layout.projectsRoot
  });
  diagnostics.push(`SECOND_DRIVER=${JSON.stringify(second)}`);

  const ledgerRowsAfterSecond = readLedger(paths);
  const secondSnapshotCount = ledgerRowsAfterSecond.filter((row) => row.eventType === "active-snapshot").length;
  assert(secondSnapshotCount === 2, `expected no additional active-snapshot events, got ${secondSnapshotCount}`);
  diagnostics.push(`ACTIVE_SNAPSHOT_COUNT_2=${secondSnapshotCount}`);

  const snapshot = readLatestSnapshot(paths);
  assert(snapshot.jobIds.length === 2, "latest snapshot jobIds mismatch");
  assert(snapshot.orphanAgentIds.length === 1, "latest snapshot orphanAgentIds mismatch");
  diagnostics.push(`LATEST_SNAPSHOT=${JSON.stringify(snapshot)}`);

  const firstRecovery = await runRecoveryHook({
    paths,
    stdinPayload: { hookEventName: "SessionStart" }
  });
  const firstBlocks = countMatches(firstRecovery.additionalContext, /<channel\b/g);
  assert(firstBlocks === 1, `expected 1 recovery block, got ${firstBlocks}`);
  diagnostics.push(`RECOVERY_1_BLOCKS=${firstBlocks}`);

  const secondRecovery = await runRecoveryHook({
    paths,
    stdinPayload: { hookEventName: "SessionStart" }
  });
  const secondBlocks = countMatches(secondRecovery.additionalContext, /<channel\b/g);
  assert(secondBlocks === 0, `expected no duplicate recovery block, got ${secondBlocks}`);
  diagnostics.push(`RECOVERY_2_BLOCKS=${secondBlocks}`);

  diagnostics.push("PASS");
  return diagnostics.join("\n");
}

try {
  const output = await main();
  process.stdout.write(`${output}\n`);
} catch (error) {
  process.stdout.write(`FAIL\n${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exitCode = 1;
}
