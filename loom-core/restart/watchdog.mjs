import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDriver } from "./driver.mjs";
import { appendLedgerEvent, resolveRestartPaths } from "./state-writer.mjs";

const STALE_MS = 5 * 60 * 1000;

function parseArgs(argv) {
  return {
    autoRestart: argv.includes("--auto-restart")
  };
}

function heartbeatStatus(paths) {
  if (!fs.existsSync(paths.heartbeatPath)) {
    return {
      exists: false,
      stale: true,
      ageSeconds: null
    };
  }
  const stat = fs.statSync(paths.heartbeatPath);
  const ageMs = Date.now() - stat.mtimeMs;
  return {
    exists: true,
    stale: ageMs >= STALE_MS,
    ageSeconds: Math.floor(ageMs / 1000)
  };
}

export async function runWatchdog(options = {}) {
  const args = parseArgs(options.argv || process.argv.slice(2));
  const autoRestart = options.autoRestart ?? args.autoRestart ?? false;
  const paths = resolveRestartPaths(options);
  const heartbeat = heartbeatStatus(paths);
  let driverResult = null;

  if (heartbeat.stale) {
    appendLedgerEvent(
      {
        eventType: "watchdog-detected-hang",
        jobId: "watchdog",
        source: "watchdog",
        status: heartbeat.exists ? "stale-heartbeat" : "missing-heartbeat",
        meta: {
          heartbeatPath: paths.heartbeatPath,
          ageSeconds: heartbeat.ageSeconds
        }
      },
      paths
    );
    if (autoRestart) {
      driverResult = await runDriver({ ...paths, mode: "soft", dryRun: false });
    }
  }

  return {
    heartbeatPath: paths.heartbeatPath,
    ledgerPath: paths.ledgerPath,
    stale: heartbeat.stale,
    ageSeconds: heartbeat.ageSeconds,
    autoRestart,
    driverResult
  };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  try {
    const result = await runWatchdog();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
