import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { ROOT_DIR, loadConfig, readClaudeGlobalEnv } from "./shared.mjs";

const config = loadConfig();
const healthUrl = `http://${config.proxy.host}:${config.proxy.port}/health`;
function buildProxyBootstrapEnv() {
  const globalEnv = readClaudeGlobalEnv();
  const allowedKeys = new Set();

  for (const provider of Object.values(config.providers || {})) {
    if (provider?.apiKeyEnv) allowedKeys.add(provider.apiKeyEnv);
    if (provider?.fallbackApiKeyEnv) allowedKeys.add(provider.fallbackApiKeyEnv);
  }

  const env = { ...process.env };
  for (const key of allowedKeys) {
    if (!env[key] && globalEnv[key]) {
      env[key] = globalEnv[key];
    }
  }

  for (const [key, value] of Object.entries(globalEnv)) {
    if (key.startsWith("MP_") && !env[key]) {
      env[key] = value;
    }
  }

  return env;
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
