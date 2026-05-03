import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { ROOT_DIR, loadConfig } from "./shared.mjs";

const config = loadConfig();
const healthUrl = `http://${config.proxy.host}:${config.proxy.port}/health`;
const settingsPath = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "settings.json");

function loadClaudeSettingsEnv() {
  try {
    const settings = JSON.parse(
      fs.readFileSync(settingsPath, "utf8").replace(/^\uFEFF+/, "")
    );
    return settings.env || {};
  } catch {
    return {};
  }
}

async function isHealthy() {
  try {
    const response = await fetch(healthUrl);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForHealthy(timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isHealthy()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

if (await isHealthy()) {
  process.exit(0);
}

const child = spawn(process.execPath, ["server.mjs"], {
  cwd: ROOT_DIR,
  env: {
    ...process.env,
    ...loadClaudeSettingsEnv()
  },
  detached: true,
  stdio: "ignore",
  windowsHide: true
});
child.unref();

const ok = await waitForHealthy(15000);
if (!ok) {
  console.error("Multi-provider proxy failed to start.");
  process.exit(1);
}
