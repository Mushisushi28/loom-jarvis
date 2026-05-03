import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  ROOT_DIR,
  loadConfig,
  getSessionModelOverride,
  setSessionModelOverride,
  clearSessionModelOverride,
  readJsonFile,
  writeJsonFile
} from "./shared.mjs";

const USER_HOME = process.env.USERPROFILE || "C:\\Users\\isaac";
const SESSIONS_DIR = path.join(USER_HOME, ".claude", "sessions");
const SESSION_SETTINGS_PATH = path.join(ROOT_DIR, "session-settings.json");

function normalizeInputPath(value = "") {
  if (!value) {
    return "";
  }
  if (/^[a-zA-Z]:\\/.test(value)) {
    return path.resolve(value);
  }
  const posixDrive = value.match(/^\/([a-zA-Z])\/(.*)$/);
  if (posixDrive) {
    return path.resolve(`${posixDrive[1].toUpperCase()}:\\${posixDrive[2].replace(/\//g, "\\")}`);
  }
  return path.resolve(value);
}

function listActiveSessions() {
  if (!fs.existsSync(SESSIONS_DIR)) {
    return [];
  }

  return fs.readdirSync(SESSIONS_DIR)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, name), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((entry) => entry.sessionId && entry.kind === "interactive");
}

function pickSession({ sessionId, cwdHint }) {
  if (sessionId) {
    return { sessionId };
  }

  const sessions = listActiveSessions();
  if (sessions.length === 0) {
    throw new Error("No active Claude sessions found in ~/.claude/sessions");
  }

  const normalizedHint = normalizeInputPath(cwdHint);
  const ranked = sessions
    .map((entry) => {
      const normalizedCwd = normalizeInputPath(entry.cwd || "");
      let score = 0;
      if (normalizedHint && normalizedCwd) {
        if (normalizedHint === normalizedCwd) {
          score += 20;
        } else if (normalizedHint.startsWith(normalizedCwd) || normalizedCwd.startsWith(normalizedHint)) {
          score += 10;
        }
      }
      if (entry.entrypoint === "cli") {
        score += 2;
      }
      if (entry.kind === "interactive") {
        score += 2;
      }
      return { ...entry, score };
    })
    .sort((a, b) => (b.score - a.score) || (b.startedAt - a.startedAt));

  return ranked[0];
}

function getModelsByProvider(config, provider) {
  return config.models.filter((entry) => entry.provider === provider);
}

function resolveZaiModel(config, rawValue) {
  const value = String(rawValue || "").trim();
  const exact = value.startsWith("zai/") ? value.slice(4) : value;
  const model = getModelsByProvider(config, "zai").find((entry) => entry.model === exact);
  if (!model) {
    throw new Error(`Unknown Z.ai model '${value}'. Run 'list-zai' to see valid options.`);
  }
  return model;
}

function resolveAnthropicModel(config, rawValue) {
  const value = String(rawValue || "").trim();
  const aliasMap = {
    opus: "claude-opus-4-6",
    sonnet: "claude-sonnet-4-6",
    haiku: "claude-haiku-4-5",
    default: "claude-sonnet-4-6"
  };
  const resolved = aliasMap[value] || value.replace(/^anthropic\//, "");
  const model = getModelsByProvider(config, "anthropic").find((entry) => entry.model === resolved);
  if (!model) {
    throw new Error(`Unknown Anthropic model '${value}'. Use one of: opus, sonnet, haiku.`);
  }
  return model;
}

function updateSessionSettingsCustomSlot(modelId, name, description) {
  const settings = readJsonFile(SESSION_SETTINGS_PATH, {});
  settings.env ||= {};
  settings.env.ANTHROPIC_CUSTOM_MODEL_OPTION = modelId;
  settings.env.ANTHROPIC_CUSTOM_MODEL_OPTION_NAME = name;
  settings.env.ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION = description;
  writeJsonFile(SESSION_SETTINGS_PATH, settings);
}

function printStatus(config, session) {
  const override = getSessionModelOverride(session.sessionId);
  const current = override?.activeMainModel || "proxy-alias-default";
  console.log(`Session: ${session.sessionId}`);
  console.log(`CWD: ${session.cwd || "(unknown)"}`);
  console.log(`Active main model: ${current}`);
  if (override?.lastChangedAt) {
    console.log(`Last changed: ${override.lastChangedAt}`);
  }

  const customSlot = readJsonFile(SESSION_SETTINGS_PATH, {}).env?.ANTHROPIC_CUSTOM_MODEL_OPTION;
  if (customSlot) {
    console.log(`Picker custom slot: ${customSlot}`);
  }

  const defaultAlias = config.aliases?.default || "(unset)";
  console.log(`Default proxy alias: ${defaultAlias}`);
}

function printZaiModels(config) {
  for (const model of getModelsByProvider(config, "zai")) {
    console.log(`${model.model}\t${model.name}`);
  }
}

function usage() {
  console.log("Usage:");
  console.log("  node main-modelctl.mjs status [--session <id>] [--cwd <path>]");
  console.log("  node main-modelctl.mjs list-zai");
  console.log("  node main-modelctl.mjs set-zai <glm-model> [--session <id>] [--cwd <path>]");
  console.log("  node main-modelctl.mjs set-anthropic <opus|sonnet|haiku|model-id> [--session <id>] [--cwd <path>]");
  console.log("  node main-modelctl.mjs clear [--session <id>] [--cwd <path>]");
}

const argv = process.argv.slice(2);
const command = argv[0];
const flags = new Map();
const positionals = [];

for (let index = 1; index < argv.length; index += 1) {
  const token = argv[index];
  if (token === "--session" || token === "--cwd") {
    flags.set(token, argv[index + 1] || "");
    index += 1;
    continue;
  }
  positionals.push(token);
}

const config = loadConfig();

try {
  if (!command || command === "help" || command === "--help") {
    usage();
    process.exit(0);
  }

  if (command === "list-zai") {
    printZaiModels(config);
    process.exit(0);
  }

  const session = pickSession({
    sessionId: flags.get("--session"),
    cwdHint: flags.get("--cwd")
  });

  if (command === "status") {
    printStatus(config, session);
    process.exit(0);
  }

  if (command === "clear") {
    clearSessionModelOverride(session.sessionId);
    console.log(`Cleared main-model override for ${session.sessionId}`);
    process.exit(0);
  }

  if (command === "set-zai") {
    const model = resolveZaiModel(config, positionals[0]);
    const fullModel = `zai/${model.model}`;
    const state = setSessionModelOverride(session.sessionId, fullModel, {
      provider: "zai",
      requestedBy: "main-modelctl"
    });
    updateSessionSettingsCustomSlot(
      fullModel,
      `Z.ai: ${model.name.replace(/^Z\.ai\s+/, "")}`,
      `Current Z.ai main-agent selection routed through the local multi-provider proxy`
    );
    console.log(`Session ${session.sessionId} main model -> ${state.activeMainModel}`);
    console.log("Applies on the next assistant turn.");
    process.exit(0);
  }

  if (command === "set-anthropic") {
    const model = resolveAnthropicModel(config, positionals[0]);
    const fullModel = `anthropic/${model.model}`;
    const state = setSessionModelOverride(session.sessionId, fullModel, {
      provider: "anthropic",
      requestedBy: "main-modelctl"
    });
    console.log(`Session ${session.sessionId} main model -> ${state.activeMainModel}`);
    console.log("Applies on the next assistant turn.");
    process.exit(0);
  }

  throw new Error(`Unknown command '${command}'`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
