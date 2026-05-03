#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { ROOT_DIR, loadConfig } from "./shared.mjs";

const config = loadConfig();
const healthUrl = `http://${config.proxy?.host || "127.0.0.1"}:${Number(config.proxy?.port || 18765)}/health`;
const wakeSentinelPath = path.join(ROOT_DIR, "proxy-watchdog.wake");

async function main() {
  try {
    const response = await fetch(healthUrl, {
      signal: AbortSignal.timeout(500)
    });
    if (response.ok) {
      process.exit(0);
    }
  } catch {
    // noop
  }

  fs.writeFileSync(wakeSentinelPath, `${new Date().toISOString()}\n`, "utf8");
  process.exit(1);
}

main();
