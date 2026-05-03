import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = __dirname;
export const CONFIG_PATH = path.join(ROOT_DIR, "config.json");
export const CATALOG_PATH = path.join(ROOT_DIR, "catalog.json");
export const LOG_PATH = path.join(ROOT_DIR, "server.log");
export const PROXY_STATE_PATH = path.join(ROOT_DIR, "proxy-state.json");
export const MAIN_SESSION_STATE_PATH = path.join(ROOT_DIR, "main-session-state.json");
export const USER_SETTINGS_PATH = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "settings.json");
export const LOCAL_SETTINGS_PATH = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "settings.local.json");

function normalizeJsonText(raw) {
  return String(raw ?? "")
    .replace(/^\uFEFF+/, "")
    .replace(/^\u200B+/, "");
}

function readUtf8Json(filePath) {
  return normalizeJsonText(fs.readFileSync(filePath, "utf8"));
}

export function loadConfig() {
  return JSON.parse(readUtf8Json(CONFIG_PATH));
}

export function readJsonFile(filePath, fallbackValue) {
  try {
    return JSON.parse(readUtf8Json(filePath));
  } catch {
    return structuredClone(fallbackValue);
  }
}

export function writeJsonFile(filePath, value) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function logLine(message, extra) {
  const line = [
    new Date().toISOString(),
    message,
    extra ? JSON.stringify(extra) : ""
  ].filter(Boolean).join(" | ");
  fs.appendFileSync(LOG_PATH, `${line}\n`);
}

export function resolveEnvValue(provider) {
  const primary = provider.apiKeyEnv ? process.env[provider.apiKeyEnv] : "";
  if (primary) {
    return primary;
  }
  const fallback = provider.fallbackApiKeyEnv ? process.env[provider.fallbackApiKeyEnv] : "";
  return fallback || "";
}

export function readSettingsEnv(filePath) {
  try {
    const settings = JSON.parse(readUtf8Json(filePath));
    return settings?.env || {};
  } catch {
    return {};
  }
}

export function readClaudeGlobalEnv() {
  return {
    ...readSettingsEnv(USER_SETTINGS_PATH),
    ...readSettingsEnv(LOCAL_SETTINGS_PATH)
  };
}

export function buildManagedModelName(provider, model) {
  return `mp-${slugify(provider)}-${slugify(model)}`;
}

export function resolveConfiguredModel(config, requestedModel) {
  const value = String(requestedModel || "").trim();
  if (!value) return null;

  const aliasTarget = value.includes("/") ? value : (config.aliases?.[value] || value);
  const models = config.models || [];
  const byFullId = new Map();
  const byManagedName = new Map();

  for (const entry of models) {
    if (!entry?.provider || !entry?.model) continue;
    const fullId = `${entry.provider}/${entry.model}`;
    byFullId.set(fullId, entry);
    byManagedName.set(buildManagedModelName(entry.provider, entry.model), entry);
  }

  const direct = byManagedName.get(value)
    || byFullId.get(aliasTarget)
    || byFullId.get(value)
    || models.find((entry) => entry.provider === "anthropic" && entry.model === value)
    || (() => {
      const matches = models.filter((entry) => entry.model === value);
      return matches.length === 1 ? matches[0] : null;
    })();

  if (!direct) return null;
  return {
    ...direct,
    fullModel: `${direct.provider}/${direct.model}`,
    managedName: buildManagedModelName(direct.provider, direct.model)
  };
}

export function isModelVerified(entry) {
  return entry?.verified !== false;
}

export function loadMainSessionState() {
  return readJsonFile(MAIN_SESSION_STATE_PATH, { sessions: {} });
}

export function getSessionModelOverride(sessionId) {
  if (!sessionId) {
    return null;
  }
  const state = loadMainSessionState();
  return state.sessions?.[sessionId] || null;
}

export function setSessionModelOverride(sessionId, activeMainModel, extra = {}) {
  if (!sessionId) {
    throw new Error("Session ID is required");
  }

  const state = loadMainSessionState();
  state.sessions[sessionId] = {
    activeMainModel,
    lastChangedAt: new Date().toISOString(),
    ...extra
  };
  writeJsonFile(MAIN_SESSION_STATE_PATH, state);
  return state.sessions[sessionId];
}

export function clearSessionModelOverride(sessionId) {
  if (!sessionId) {
    throw new Error("Session ID is required");
  }

  const state = loadMainSessionState();
  delete state.sessions[sessionId];
  writeJsonFile(MAIN_SESSION_STATE_PATH, state);
}

export function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function flattenTextContent(content) {
  if (!content) {
    return "";
  }
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") {
        return part;
      }
      if (part?.type === "text") {
        return part.text || "";
      }
      return "";
    }).join("");
  }
  return "";
}

export function estimateTokensFromJson(value) {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return Math.max(1, Math.ceil(raw.length / 4));
}
