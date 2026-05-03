# Section 1: Root-Cause Analysis

## 1. `mp-zai-glm-5-turbo` route miss
- Evidence:
  - `C:/Users/isaac/.claude/multi-provider/config.json:127-139` defines `provider: "zai"` / `model: "glm-5-turbo"`.
  - `C:/Users/isaac/.claude/multi-provider/catalog.json:112-124` contains the generated alias `name: "mp-zai-glm-5-turbo"` -> `model: "zai/glm-5-turbo"`.
  - `C:/Users/isaac/.claude/multi-provider/server.mjs:118-155` resolves `mp-*` names only through `CATALOG_NAME_MAP`, then falls back to aliases and raw strings.
  - `C:/Users/isaac/.claude/multi-provider/server.log:3735-3754`, `6691-6796`, `13067-14646` repeatedly log `No provider route for model 'mp-zai-glm-5-turbo'`.
- Root cause:
  - The runtime router uses generated `catalog.json` as the authoritative source for `mp-*` names, but the real source of truth is `config.json`.
  - If `catalog.json` is stale, partially regenerated, or not yet refreshed in the running proxy, `mp-zai-glm-5-turbo` becomes unroutable even though `config.json` still declares the model.
- Severity: `P0`
- Current fix status:
  - A partial mitigation exists in `server.mjs:127-132` (`loadCatalogNameMap()` on miss), but it is still coupled to `catalog.json`. This needs new code.

## 2. Codex/OpenAI models are only partially decoupled from the proxy
- Evidence:
  - `C:/Users/isaac/.claude/multi-provider/config.json:21-24` registers `openai` inside the proxy provider table.
  - `C:/Users/isaac/.claude/multi-provider/catalog.json:141-181` generates `mp-openai-*` aliases.
  - `C:/Users/isaac/.claude/multi-provider/child-session.mjs:45-65` direct-routes only `openai/*` strings to `codex-runner.mjs`; it does not direct-route `mp-openai-*`.
  - `C:/Users/isaac/.claude/multi-provider/server.mjs:964-990` runs Codex CLI in `process.cwd()`, which is the proxy directory, not the caller's working directory.
- Root cause:
  - The "good" path already exists for explicit `openai/...` model strings, but the model catalog and MCP surfaces still expose `mp-openai-*` names that fall back through the proxy.
  - The proxy-side Codex bridge is the wrong abstraction for an OAuth-backed CLI because it cannot faithfully preserve the caller cwd and is forced to pretend a CLI is an API provider.
- Severity: `P1`
- Current fix status:
  - A partial fix exists for `openai/*` only (`child-session.mjs:53-65`). The `mp-openai-*` path and the proxy-side Codex bridge need new code / new routing policy.

## 3. Z.ai catalog expansion outran runtime verification
- Evidence:
  - `C:/Users/isaac/.claude/multi-provider/zai-model-scan.json:1-59` shows only seven verified models from the Apr 3 probe.
  - `C:/Users/isaac/.claude/multi-provider/config.json:193-376` and `434-444` add many newer Z.ai models without a first-class `verified` boolean.
  - Some unprobed entries still carry stale `"verified"` tags, e.g. `glm-4.6v` at `config.json:193-204`, `glm-5v-turbo` at `218-230`, and `cogvideox-3` at `434-444`.
  - `C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs:152-178` lists every catalog entry blindly.
- Root cause:
  - Verification is encoded informally in tags and descriptions, not as an enforced field consumed by routing/UI code.
  - The catalog picker surface therefore promotes unverified Z.ai entries as if they were production-safe.
- Severity: `P1`
- Current fix status:
  - No real fix exists in current code. This needs new data fields and MCP-side enforcement.

## 4. Push notifications risk re-triggering the Claude Code stdin-close bug
- Evidence:
  - `C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs:13-16` writes raw JSON-RPC directly to stdout with no closed-channel guard.
  - `C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs:68-95` emits asynchronous `notifications/claude/channel` messages outside the request/response path.
  - `C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs:114-141` holds an `fs.watch()` / polling loop open while jobs are tracked.
  - `C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs:669-684` only handles stdin `data`; there is no `end`/`close` transport shutdown path.
- Root cause:
  - The notification path assumes the MCP stdio transport is stable for the lifetime of background jobs.
  - If the parent side closes stdin/stdout during the known bug window, this process can keep watchers alive and still attempt to write channel notifications into a dead transport.
- Severity: `P1`
- Current fix status:
  - No fix exists. This needs both transport hardening and an off-by-default feature flag.

## 5. Global `ANTHROPIC_BASE_URL` remains in the bootstrap blast radius
- Evidence:
  - `C:/Users/isaac/.claude/multi-provider/child-session.mjs:23-27` merges `~/.claude/settings.json` and `~/.claude/settings.local.json` env into every child process.
  - `C:/Users/isaac/.claude/multi-provider/ensure-proxy.mjs:11-20` reads global settings env, and `46-55` injects it into the proxy process.
  - `C:/Users/isaac/.claude/multi-provider/session-settings.json:17-24` already shows the intended safe pattern: scoped, local, per-stack env.
- Root cause:
  - Global Claude settings are treated as a bootstrap env source for the proxy stack, so a poisoned `env.ANTHROPIC_BASE_URL` becomes a system-wide transport override instead of a per-process override.
  - That is exactly the failure mode that killed native OAuth sessions earlier tonight.
- Severity: `P0`
- Current fix status:
  - The operational rollback exists outside this repo, but there is no in-repo guard yet. This needs new code.

# Section 2: Architectural Recommendation

- `C:/Users/isaac/.claude/multi-provider/server.mjs` — `REFACTOR`: keep the proxy, but route from `config.json`, not from generated catalog aliases, and add safe-mode startup refusal.
- `C:/Users/isaac/.claude/multi-provider/config.json` — `REFACTOR`: make verification and dispatch policy explicit in the source-of-truth config.
- `C:/Users/isaac/.claude/multi-provider/catalog.json` — `KEEP`: treat as generated output only; regenerate from `config.json` + `generate-subagents.mjs`, do not make it a routing dependency.
- `C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs` — `REFACTOR`: make model listing and execution consume config-backed verification state and disable async notifications by default.
- `C:/Users/isaac/.claude/multi-provider/generate-subagents.mjs` — `REFACTOR`: preserve verification metadata in generated catalog output and derive names from shared logic.
- `C:/Users/isaac/.claude/multi-provider/child-session.mjs` — `REFACTOR`: normalize `mp-*` names to canonical `provider/model`, route all Codex models directly, and scrub dangerous Anthropic transport overrides from child env.
- `C:/Users/isaac/.claude/multi-provider/codex-runner.mjs` — `KEEP`: the direct Codex runner is the right primitive once the proxy path is no longer used for Codex MPS dispatch.
- `C:/Users/isaac/.claude/multi-provider/proxy-watchdog.mjs` — `KEEP`: it is orthogonal and already restarts the proxy without touching OAuth settings.
- `C:/Users/isaac/.claude/multi-provider/zai-model-scan.json` — `KEEP`: overwrite via a new probe script; do not hand-edit.
- `C:/Users/isaac/.claude/multi-provider/shared.mjs` — `REFACTOR`: centralize model resolution and global-settings reads here so routing logic is not duplicated.
- `C:/Users/isaac/.claude/multi-provider/ensure-proxy.mjs` — `REFACTOR`: pass only the bootstrap env the proxy actually needs; do not inherit the entire global Claude env.
- `C:/Users/isaac/.claude/multi-provider/job-runner.mjs` — `KEEP`: background job execution is fine; the issue is the MCP transport notification path, not job execution.
- `C:/Users/isaac/.claude/multi-provider/job-completion-shared.mjs` — `KEEP`: harmless as a file-based completion inbox; not in the hot routing path.
- `C:/Users/isaac/.claude/multi-provider/main-modelctl.mjs` — `KEEP`: main-session switching is not the source of the five failures; optional future enhancement is to hide unverified Z.ai models there too.

# Section 3: Concrete Patches (UNIFIED DIFFS)

## 3.1 `shared.mjs`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/shared.mjs
+++ b/C:/Users/isaac/.claude/multi-provider/shared.mjs
@@ -10,6 +10,8 @@ export const CATALOG_PATH = path.join(ROOT_DIR, "catalog.json");
 export const LOG_PATH = path.join(ROOT_DIR, "server.log");
 export const PROXY_STATE_PATH = path.join(ROOT_DIR, "proxy-state.json");
 export const MAIN_SESSION_STATE_PATH = path.join(ROOT_DIR, "main-session-state.json");
+export const USER_SETTINGS_PATH = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "settings.json");
+export const LOCAL_SETTINGS_PATH = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "settings.local.json");
 
 function normalizeJsonText(raw) {
   return String(raw ?? "")
@@ -57,6 +59,63 @@ export function resolveEnvValue(provider) {
   return fallback || "";
 }
 
+export function readSettingsEnv(filePath) {
+  try {
+    const settings = JSON.parse(readUtf8Json(filePath));
+    return settings?.env || {};
+  } catch {
+    return {};
+  }
+}
+
+export function readClaudeGlobalEnv() {
+  return {
+    ...readSettingsEnv(USER_SETTINGS_PATH),
+    ...readSettingsEnv(LOCAL_SETTINGS_PATH)
+  };
+}
+
+export function buildManagedModelName(provider, model) {
+  return `mp-${slugify(provider)}-${slugify(model)}`;
+}
+
+export function resolveConfiguredModel(config, requestedModel) {
+  const value = String(requestedModel || "").trim();
+  if (!value) return null;
+
+  const aliasTarget = value.includes("/") ? value : (config.aliases?.[value] || value);
+  const models = config.models || [];
+  const byFullId = new Map();
+  const byManagedName = new Map();
+
+  for (const entry of models) {
+    if (!entry?.provider || !entry?.model) continue;
+    const fullId = `${entry.provider}/${entry.model}`;
+    byFullId.set(fullId, entry);
+    byManagedName.set(buildManagedModelName(entry.provider, entry.model), entry);
+  }
+
+  const direct = byManagedName.get(value)
+    || byFullId.get(aliasTarget)
+    || byFullId.get(value)
+    || models.find((entry) => entry.provider === "anthropic" && entry.model === value)
+    || (() => {
+      const matches = models.filter((entry) => entry.model === value);
+      return matches.length === 1 ? matches[0] : null;
+    })();
+
+  if (!direct) return null;
+  return {
+    ...direct,
+    fullModel: `${direct.provider}/${direct.model}`,
+    managedName: buildManagedModelName(direct.provider, direct.model)
+  };
+}
+
+export function isModelVerified(entry) {
+  return entry?.verified !== false;
+}
+
 export function loadMainSessionState() {
   return readJsonFile(MAIN_SESSION_STATE_PATH, { sessions: {} });
 }
```

## 3.2 `config.json`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/config.json
+++ b/C:/Users/isaac/.claude/multi-provider/config.json
@@ -2,7 +2,11 @@
   "proxy": {
     "host": "127.0.0.1",
     "port": 18765,
-    "timeoutMs": 300000
+    "timeoutMs": 300000,
+    "safeMode": {
+      "enabled": true,
+      "refuseGlobalAnthropicBaseUrl": true
+    }
   },
   "providers": {
     "anthropic": {
@@ -19,8 +23,9 @@
       "fallbackApiKeyEnv": "Z_AI_API_KEY"
     },
     "openai": {
-      "enabled": true,
-      "type": "codex-cli"
+      "enabled": false,
+      "type": "codex-cli",
+      "dispatch": "direct-only"
     }
   },
   "models": [
@@ -35,7 +40,8 @@
         "reasoning",
         "architecture",
         "deep"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "anthropic",
@@ -47,7 +53,8 @@
       "tags": [
         "coding",
         "general"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "anthropic",
@@ -59,7 +66,8 @@
       "tags": [
         "fast",
         "cheap"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -70,9 +78,10 @@
       "maxOutputTokens": 16384,
       "tags": [
         "general",
-        "verified",
-        "legacy"
-      ]
+        "legacy",
+        "verified"
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -85,7 +94,8 @@
         "fast",
         "cheap",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -97,7 +107,8 @@
       "tags": [
         "general",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -109,7 +120,8 @@
       "tags": [
         "general",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -122,7 +134,8 @@
         "reasoning",
         "deep",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -135,7 +148,8 @@
         "general",
         "budget",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -147,9 +161,10 @@
       "tags": [
         "reasoning",
         "general",
-        "verified",
-        "latest"
-      ]
+        "latest",
+        "verified"
+      ],
+      "verified": true
     },
     {
       "provider": "openai",
@@ -162,7 +177,8 @@
         "coding",
         "general",
         "codex"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "openai",
@@ -175,7 +191,8 @@
         "coding",
         "fast",
         "codex"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "openai",
@@ -188,19 +205,20 @@
         "fast",
         "cheap",
         "codex"
-      ]
+      ],
+      "verified": true
     },
     {
       "name": "Z.ai GLM-4.6v",
       "tags": [
-        "vision",
-        "verified"
+        "vision"
       ],
       "provider": "zai",
       "description": "Verified on this account; GLM 4.6 vision model with image understanding.",
       "model": "glm-4.6v",
       "effort": "medium",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.7-Flash",
@@ -213,20 +231,21 @@
       "description": "Free flash model from Z.ai; zero cost, useful for cheap parallel sweeps.",
       "model": "glm-4.7-flash",
       "effort": "low",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-5v-Turbo",
       "tags": [
         "vision",
-        "budget",
-        "verified"
+        "budget"
       ],
       "provider": "zai",
       "description": "Vision variant of GLM-5-Turbo; image understanding with turbo speed.",
       "model": "glm-5v-turbo",
       "effort": "medium",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.5v",
@@ -238,7 +257,8 @@
       "description": "Legacy GLM 4.5 vision model with image understanding.",
       "model": "glm-4.5v",
       "effort": "low",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4-Plus",
@@ -251,7 +271,8 @@
       "description": "High-concurrency (20) GLM 4 Plus worker for bulk parallel sweeps.",
       "model": "glm-4-plus",
       "effort": "medium",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.5-AirX",
@@ -263,7 +284,8 @@
       "description": "Lighter and faster GLM 4.5 AirX variant with concurrency 5.",
       "model": "glm-4.5-airx",
       "effort": "low",
-      "maxOutputTokens": 8192
+      "maxOutputTokens": 8192,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.5-Flash",
@@ -276,7 +298,8 @@
       "description": "Ultra-fast GLM 4.5 flash model for quick lightweight tasks.",
       "model": "glm-4.5-flash",
       "effort": "low",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.6V-Flash",
@@ -289,7 +312,8 @@
       "description": "FREE GLM 4.6 vision flash model for zero-cost image understanding.",
       "model": "glm-4.6v-flash",
       "effort": "low",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.6V-FlashX",
@@ -301,7 +325,8 @@
       "description": "Enhanced GLM 4.6 vision flash model with concurrency 3.",
       "model": "glm-4.6v-flashx",
       "effort": "low",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-4.7-FlashX",
@@ -313,7 +338,8 @@
       "description": "Enhanced GLM 4.7 flash model with better quality than GLM-4.7-Flash.",
       "model": "glm-4.7-flashx",
       "effort": "low",
-      "maxOutputTokens": 16384
+      "maxOutputTokens": 16384,
+      "verified": false
     },
     {
       "name": "Z.ai GLM-OCR",
@@ -325,7 +351,8 @@
       "provider": "zai",
       "description": "Specialized OCR model for text extraction from images and documents.",
       "model": "glm-ocr",
-      "effort": "low"
+      "effort": "low",
+      "verified": false
     },
     {
       "name": "Z.ai GLM-ASR-2512",
@@ -337,7 +364,8 @@
       "provider": "zai",
       "description": "Specialized ASR model for audio transcription and speech understanding.",
       "model": "glm-asr-2512",
-      "effort": "low"
+      "effort": "low",
+      "verified": false
     },
     {
       "name": "Z.ai GLM-Image",
@@ -348,7 +376,8 @@
       "provider": "zai",
       "description": "Specialized image generation model for creating and editing images.",
       "model": "glm-image",
-      "effort": "low"
+      "effort": "low",
+      "verified": false
     },
     {
       "name": "Z.ai CogView-4-250304",
@@ -359,7 +388,8 @@
       "provider": "zai",
       "description": "Dedicated text-to-image generation model with concurrency 5.",
       "model": "cogview-4-250304",
-      "effort": "low"
+      "effort": "low",
+      "verified": false
     },
     {
       "name": "Z.ai AutoGLM-Phone-Multilingual",
@@ -372,7 +402,8 @@
       "provider": "zai",
       "description": "Specialized mobile phone GUI automation model across multiple languages.",
       "model": "autoglm-phone-multilingual",
-      "effort": "medium"
+      "effort": "medium",
+      "verified": false
     },
     {
       "provider": "anthropic",
@@ -386,7 +417,8 @@
         "deep",
         "legacy",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "anthropic",
@@ -400,7 +432,8 @@
         "general",
         "legacy",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "anthropic",
@@ -414,7 +447,8 @@
         "deep",
         "legacy",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "anthropic",
@@ -428,7 +462,8 @@
         "deep",
         "legacy",
         "verified"
-      ]
+      ],
+      "verified": true
     },
     {
       "provider": "zai",
@@ -438,9 +473,9 @@
       "effort": "low",
       "tags": [
         "video-gen",
-        "specialized",
-        "verified"
-      ]
+        "specialized"
+      ],
+      "verified": false
     }
   ],
   "aliases": {
```

## 3.3 `ensure-proxy.mjs`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/ensure-proxy.mjs
+++ b/C:/Users/isaac/.claude/multi-provider/ensure-proxy.mjs
@@ -2,21 +2,33 @@ import { spawn } from "node:child_process";
 import fs from "node:fs";
 import path from "node:path";
 import process from "node:process";
-import { ROOT_DIR, loadConfig } from "./shared.mjs";
+import { ROOT_DIR, loadConfig, readClaudeGlobalEnv } from "./shared.mjs";
 
 const config = loadConfig();
 const healthUrl = `http://${config.proxy.host}:${config.proxy.port}/health`;
-const settingsPath = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "settings.json");
+function buildProxyBootstrapEnv() {
+  const globalEnv = readClaudeGlobalEnv();
+  const allowedKeys = new Set();
 
-function loadClaudeSettingsEnv() {
-  try {
-    const settings = JSON.parse(
-      fs.readFileSync(settingsPath, "utf8").replace(/^\uFEFF+/, "")
-    );
-    return settings.env || {};
-  } catch {
-    return {};
+  for (const provider of Object.values(config.providers || {})) {
+    if (provider?.apiKeyEnv) allowedKeys.add(provider.apiKeyEnv);
+    if (provider?.fallbackApiKeyEnv) allowedKeys.add(provider.fallbackApiKeyEnv);
   }
+
+  const env = { ...process.env };
+  for (const key of allowedKeys) {
+    if (!env[key] && globalEnv[key]) {
+      env[key] = globalEnv[key];
+    }
+  }
+
+  for (const [key, value] of Object.entries(globalEnv)) {
+    if (key.startsWith("MP_") && !env[key]) {
+      env[key] = value;
+    }
+  }
+
+  return env;
 }
 
 async function isHealthy() {
@@ -46,9 +58,7 @@ if (await isHealthy()) {
 const child = spawn(process.execPath, ["server.mjs"], {
   cwd: ROOT_DIR,
   env: {
-    ...process.env,
-    ...loadClaudeSettingsEnv()
+    ...buildProxyBootstrapEnv()
   },
   detached: true,
   stdio: "ignore",
```

## 3.4 `child-session.mjs`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/child-session.mjs
+++ b/C:/Users/isaac/.claude/multi-provider/child-session.mjs
@@ -2,6 +2,7 @@ import fs from "node:fs";
 import { spawn, spawnSync } from "node:child_process";
 import process from "node:process";
 import path from "node:path";
+import { loadConfig, readClaudeGlobalEnv, resolveConfiguredModel } from "./shared.mjs";
 
 export const CLAUDE_EXE = "C:\\Users\\isaac\\.local\\bin\\claude.exe";
 export const OAUTH_SETTINGS = "C:\\Users\\isaac\\.claude\\multi-provider\\oauth-test-settings.json";
@@ -11,20 +12,8 @@ export const LOCAL_SETTINGS = "C:\\Users\\isaac\\.claude\\settings.local.json";
 export const ENSURE_PROXY = "C:\\Users\\isaac\\.claude\\multi-provider\\ensure-proxy.mjs";
 export const CODEX_RUNNER = "C:\\Users\\isaac\\.claude\\multi-provider\\codex-runner.mjs";
 
-function readSettingsEnv(filePath) {
-  try {
-    const settings = JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
-    return settings?.env || {};
-  } catch {
-    return {};
-  }
-}
-
 export function readClaudeEnv() {
-  return {
-    ...readSettingsEnv(USER_SETTINGS),
-    ...readSettingsEnv(LOCAL_SETTINGS)
-  };
+  return readClaudeGlobalEnv();
 }
 
 export function isAnthropicModel(model) {
@@ -51,22 +40,26 @@ export function normalizeCodexModel(model) {
 }
 
 export function buildChildInvocation(model, prompt) {
-  if (isCodexModel(model)) {
+  const descriptor = resolveConfiguredModel(loadConfig(), model);
+
+  if (descriptor?.provider === "openai" || isCodexModel(model)) {
     return {
       route: "codex",
       anthropic: false,
       file: process.execPath,
       args: [
         CODEX_RUNNER,
-        normalizeCodexModel(model),
+        descriptor?.model || normalizeCodexModel(model),
         process.cwd(),
         prompt
       ]
     };
   }
 
-  const anthropic = isAnthropicModel(model);
-  const normalizedModel = anthropic ? normalizeAnthropicModel(model) : model;
+  const anthropic = descriptor ? descriptor.provider === "anthropic" : isAnthropicModel(model);
+  const normalizedModel = descriptor
+    ? (anthropic ? descriptor.model : `${descriptor.provider}/${descriptor.model}`)
+    : (anthropic ? normalizeAnthropicModel(model) : model);
   const args = [
     "-p",
     "--bare",
@@ -99,6 +92,9 @@ export function spawnChildSession(model, prompt, cwd, extraOptions = {}) {
   };
 
   if (invocation.route === "gateway") {
+    delete env.ANTHROPIC_BASE_URL;
+    delete env.ANTHROPIC_API_KEY;
+
     const ensured = spawnSync(process.execPath, [ENSURE_PROXY], {
       cwd: "C:\\Users\\isaac\\.claude\\multi-provider",
       env,
@@ -117,6 +113,8 @@ export function spawnChildSession(model, prompt, cwd, extraOptions = {}) {
   }
 
   if (invocation.route === "codex") {
+    delete env.ANTHROPIC_BASE_URL;
+    delete env.ANTHROPIC_API_KEY;
     invocation.args[2] = cwd;
   }
 
```

## 3.5 `generate-subagents.mjs`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/generate-subagents.mjs
+++ b/C:/Users/isaac/.claude/multi-provider/generate-subagents.mjs
@@ -1,12 +1,10 @@
 import fs from "node:fs";
 import path from "node:path";
-import { CATALOG_PATH, loadConfig, slugify } from "./shared.mjs";
+import { CATALOG_PATH, buildManagedModelName, loadConfig } from "./shared.mjs";
 
 const AGENTS_DIR = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "agents");
-const MANAGED_PREFIX = "mp-";
-
 function renderAgent(modelConfig) {
-  const name = `${MANAGED_PREFIX}${slugify(modelConfig.provider)}-${slugify(modelConfig.model)}`;
+  const name = buildManagedModelName(modelConfig.provider, modelConfig.model);
   const modelRef = `${modelConfig.provider}/${modelConfig.model}`;
   const tags = (modelConfig.tags || []).join(", ");
   const effort = modelConfig.effort || "medium";
@@ -56,7 +54,8 @@ function main() {
       displayName: modelConfig.name,
       description: modelConfig.description,
       effort: modelConfig.effort || "medium",
-      tags: modelConfig.tags || []
+      tags: modelConfig.tags || [],
+      verified: modelConfig.verified !== false
     });
   }
```

## 3.6 `server.mjs`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/server.mjs
+++ b/C:/Users/isaac/.claude/multi-provider/server.mjs
@@ -12,7 +12,11 @@ import {
   getSessionModelOverride,
   loadConfig,
   logLine,
-  resolveEnvValue
+  readSettingsEnv,
+  resolveConfiguredModel,
+  resolveEnvValue,
+  USER_SETTINGS_PATH,
+  LOCAL_SETTINGS_PATH
 } from "./shared.mjs";
 
 const __dirname = new URL(".", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
@@ -120,9 +124,11 @@ function resolveTarget(config, requestedModel) {
     throw new Error("Missing model");
   }
 
-  // mp-* prefix == generated subagent catalog name (e.g. "mp-zai-glm-5-turbo").
-  // Look up the underlying provider/model in the catalog. If the name is missing
-  // from the in-memory map, refresh once (handles new entries added after start).
+  const configured = resolveConfiguredModel(config, requestedModel);
+  if (configured) {
+    return { provider: configured.provider, model: configured.model, requestedModel };
+  }
+
   let catalogResolved = null;
   if (requestedModel.startsWith("mp-")) {
     catalogResolved = CATALOG_NAME_MAP[requestedModel];
@@ -140,8 +146,6 @@ function resolveTarget(config, requestedModel) {
     const slashIndex = routed.indexOf("/");
     const provider = routed.slice(0, slashIndex);
     let model = routed.slice(slashIndex + 1);
-    // Defense-in-depth: slugification turns "glm-4.5" into "glm-4-5".
-    // Z.ai expects dotted model codes, not dashed. Normalize back.
     if (provider === "zai" && model.includes("-")) {
       model = model.replace(/(\d)-(\d)/g, "$1.$2");
     }
@@ -229,6 +233,28 @@ function buildForwardHeaders(req, provider, upstreamApiKey) {
   return headers;
 }
 
+function assertSafeMode(config) {
+  const safeMode = config.proxy?.safeMode;
+  if (safeMode === false || safeMode?.enabled === false) {
+    return;
+  }
+
+  const poisoned = [];
+  const userEnv = readSettingsEnv(USER_SETTINGS_PATH);
+  const localEnv = readSettingsEnv(LOCAL_SETTINGS_PATH);
+
+  if (userEnv.ANTHROPIC_BASE_URL) {
+    poisoned.push(`${USER_SETTINGS_PATH}: env.ANTHROPIC_BASE_URL=${userEnv.ANTHROPIC_BASE_URL}`);
+  }
+  if (localEnv.ANTHROPIC_BASE_URL) {
+    poisoned.push(`${LOCAL_SETTINGS_PATH}: env.ANTHROPIC_BASE_URL=${localEnv.ANTHROPIC_BASE_URL}`);
+  }
+
+  if (poisoned.length) {
+    throw new Error(`Proxy safe mode refusal: global ANTHROPIC_BASE_URL is set. Remove it from ~/.claude/settings*.json before starting the multi-provider proxy. Offending entries: ${poisoned.join("; ")}`);
+  }
+}
+
 function normalizeUpstreamApiKey(provider, rawApiKey) {
   if (!rawApiKey) {
     return "";
@@ -1053,6 +1079,7 @@ async function proxyCodexCli(req, res, target, body) {
 
 async function main() {
   const config = loadConfig();
+  assertSafeMode(config);
   writeState(config);
 
   // Build ceiling map at startup from config
```

## 3.7 `subagent-mcp.mjs`

```diff
--- a/C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs
+++ b/C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs
@@ -4,16 +4,38 @@ import crypto from "node:crypto";
 import { spawn } from "node:child_process";
 import process from "node:process";
-import { CATALOG_PATH } from "./shared.mjs";
+import { buildManagedModelName, isModelVerified, loadConfig, resolveConfiguredModel } from "./shared.mjs";
 import { runChild, readClaudeEnv } from "./child-session.mjs";
 
 const ROOT_DIR = "C:\\Users\\isaac\\.claude\\multi-provider";
 const JOBS_DIR = path.join(ROOT_DIR, "jobs");
 const JOB_RUNNER = path.join(ROOT_DIR, "job-runner.mjs");
 
-function writeMessage(message) {
-  const json = JSON.stringify(message);
-  process.stdout.write(json + "\n");
-}
+let outputClosed = false;
+const PUSH_NOTIFICATIONS_ENABLED = process.env.MP_ENABLE_COMPLETION_NOTIFICATIONS === "1";
+
+function shutdownJobsWatcher() {
+  if (!jobsWatcher) return;
+  try {
+    jobsWatcher.close();
+  } catch {
+  }
+  jobsWatcher = null;
+}
+
+function writeMessage(message) {
+  if (outputClosed) return false;
+  try {
+    const json = JSON.stringify(message);
+    process.stdout.write(json + "\n");
+    return true;
+  } catch {
+    outputClosed = true;
+    shutdownJobsWatcher();
+    return false;
+  }
+}
@@ -144,35 +166,46 @@ function trackJob(jobId) {
   checkJobFile(path.join(JOBS_DIR, `${jobId}.json`));
 }
 
-function readCatalog() {
-  if (!fs.existsSync(CATALOG_PATH)) {
-    return [];
-  }
-  const data = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
-  return data.models || [];
+function readConfig() {
+  return loadConfig();
 }
 
-function buildListText() {
+function listVisibleModels(includeUnverified = false) {
+  const models = readConfig().models || [];
+  return models.filter((entry) => {
+    if (entry.provider !== "zai") return true;
+    return includeUnverified || isModelVerified(entry);
+  });
+}
+
+function resolveToolModel(model, allowUnverified = false) {
+  const entry = resolveConfiguredModel(readConfig(), model);
+  if (!entry) {
+    throw new Error(`Unknown model '${model}'. Use list_multi_provider_models to see valid model strings.`);
+  }
+  if (entry.provider === "zai" && !allowUnverified && !isModelVerified(entry)) {
+    throw new Error(`Model '${entry.fullModel}' is currently unverified on this account. Re-run with allow_unverified=true only after a fresh probe.`);
+  }
+  return entry;
+}
+
+function buildListText(includeUnverified = false) {
   const lines = [
-    "Anthropic OAuth models:",
+    "Anthropic OAuth aliases:",
     "- sonnet",
     "- opus",
     "- haiku",
     ""
   ];
 
-  const catalog = readCatalog();
+  const visible = listVisibleModels(includeUnverified);
+  const hiddenUnverified = includeUnverified
+    ? 0
+    : (readConfig().models || []).filter((entry) => entry.provider === "zai" && !isModelVerified(entry)).length;
   const byProvider = new Map();
-  for (const item of catalog) {
-    if (!byProvider.has(item.provider)) {
-      byProvider.set(item.provider, []);
-    }
+  for (const item of visible) {
+    if (!byProvider.has(item.provider)) byProvider.set(item.provider, []);
     byProvider.get(item.provider).push(item);
   }
 
   for (const [provider, items] of byProvider) {
     lines.push(`${provider}:`);
     for (const item of items) {
-      lines.push(`- ${item.model} (${item.name}) via ${item.name.replace(/\s+/g, " ")}`);
+      const alias = buildManagedModelName(item.provider, item.model);
+      const verified = item.provider === "zai" ? (isModelVerified(item) ? "verified" : "unverified") : "verified";
+      lines.push(`- ${item.provider}/${item.model} | alias: ${alias} | ${verified} | ${item.name}`);
     }
     lines.push("");
   }
+
+  if (hiddenUnverified > 0) {
+    lines.push(`Hidden unverified Z.ai models: ${hiddenUnverified} (pass include_unverified=true to display them).`);
+  }
 
   return lines.join("\n").trim();
 }
@@ -300,12 +333,18 @@ async function handleToolCall(id, params) {
   if (name === "list_multi_provider_models") {
     writeMessage({
       jsonrpc: "2.0",
       id,
       result: {
         content: [
           {
             type: "text",
-            text: buildListText()
+            text: buildListText(args.include_unverified === true)
           }
         ]
       }
     });
     return;
@@ -316,6 +355,19 @@ async function handleToolCall(id, params) {
   if (name === "run_multi_provider_subagent") {
     const model = args.model;
     const prompt = args.prompt;
     const cwd = args.cwd || process.cwd();
+    const allowUnverified = args.allow_unverified === true;
+
+    let resolved;
+    try {
+      resolved = resolveToolModel(model, allowUnverified);
+    } catch (error) {
+      writeMessage({
+        jsonrpc: "2.0",
+        id,
+        result: { isError: true, content: [{ type: "text", text: error.message }] }
+      });
+      return;
+    }
 
     if (!model || !prompt) {
       writeMessage({
@@ -335,9 +387,10 @@ async function handleToolCall(id, params) {
       return;
     }
 
-    const result = await runChild(model, prompt, cwd);
+    const effectiveModel = resolved.fullModel;
+    const result = await runChild(effectiveModel, prompt, cwd);
     const body = [
-      `Model: ${model}`,
+      `Model: ${effectiveModel}`,
       `Exit code: ${result.code}`,
       "",
       "Output:",
@@ -367,6 +420,20 @@ async function handleToolCall(id, params) {
   if (name === "start_multi_provider_subagent") {
     const model = args.model;
     const prompt = args.prompt;
     const cwd = args.cwd || process.cwd();
+    const allowUnverified = args.allow_unverified === true;
+
+    let resolved;
+    try {
+      resolved = resolveToolModel(model, allowUnverified);
+    } catch (error) {
+      writeMessage({
+        jsonrpc: "2.0",
+        id,
+        result: { isError: true, content: [{ type: "text", text: error.message }] }
+      });
+      return;
+    }
 
     if (!model || !prompt) {
       writeMessage({
@@ -386,8 +453,12 @@ async function handleToolCall(id, params) {
       return;
     }
 
-    const job = createBackgroundJob(model, prompt, cwd);
-    trackJob(job.id);
+    const effectiveModel = resolved.fullModel;
+    const job = createBackgroundJob(effectiveModel, prompt, cwd);
+    if (PUSH_NOTIFICATIONS_ENABLED) {
+      trackJob(job.id);
+    }
+
     writeMessage({
       jsonrpc: "2.0",
       id,
@@ -399,8 +470,10 @@ async function handleToolCall(id, params) {
               "Background subagent started.",
               formatJobStatus(job),
               "",
-              "A <task-notification> block will be pushed to this session when the job finishes (no polling required).",
-              "Use get_multi_provider_subagent_status or get_multi_provider_subagent_result with this job ID for manual checks."
+              ...(PUSH_NOTIFICATIONS_ENABLED
+                ? ["A <task-notification> block will be pushed to this session when the job finishes."]
+                : ["Push notifications are disabled by default. Poll with get_multi_provider_subagent_status or get_multi_provider_subagent_result."])
             ].join("\n")
           }
         ]
@@ -552,16 +625,24 @@ function handleMessage(message) {
             name: "list_multi_provider_models",
             description: "List the available Anthropic OAuth models and configured external multi-provider models.",
             inputSchema: {
               type: "object",
-              properties: {},
+              properties: {
+                include_unverified: {
+                  type: "boolean",
+                  description: "Include Z.ai models that are present in config.json but not verified by the latest probe."
+                }
+              },
               additionalProperties: false
             }
           },
           {
             name: "run_multi_provider_subagent",
             description: "Run a child Claude Code worker on a specific model. Anthropic models use native OAuth. External models use the multi-provider gateway.",
             inputSchema: {
               type: "object",
               properties: {
                 model: {
                   type: "string",
-                  description: "Model to run, for example sonnet, opus, haiku, zai/glm-5-turbo, or openai/gpt-4.1"
+                  description: "Model to run, for example sonnet, opus, haiku, zai/glm-5-turbo, openai/gpt-5.4, or mp-openai-gpt-5-4"
                 },
                 prompt: {
                   type: "string",
                   description: "Prompt to hand to the child worker"
@@ -571,6 +652,10 @@ function handleMessage(message) {
                 cwd: {
                   type: "string",
                   description: "Working directory for the child worker"
+                },
+                allow_unverified: {
+                  type: "boolean",
+                  description: "Override the default guard that hides unverified Z.ai models. Use only after a fresh probe confirms the model works."
                 }
               },
               required: [
@@ -592,7 +677,7 @@ function handleMessage(message) {
               properties: {
                 model: {
                   type: "string",
-                  description: "Model to run, for example sonnet, opus, haiku, zai/glm-5-turbo, or openai/gpt-4.1"
+                  description: "Model to run, for example sonnet, opus, haiku, zai/glm-5-turbo, openai/gpt-5.4, or mp-openai-gpt-5-4"
                 },
                 prompt: {
                   type: "string",
@@ -602,6 +687,10 @@ function handleMessage(message) {
                 cwd: {
                   type: "string",
                   description: "Working directory for the child worker"
+                },
+                allow_unverified: {
+                  type: "boolean",
+                  description: "Override the default guard that hides unverified Z.ai models. Use only after a fresh probe confirms the model works."
                 }
               },
               required: [
@@ -684,0 +773,14 @@
+process.stdout.on("error", () => {
+  outputClosed = true;
+  shutdownJobsWatcher();
+  setImmediate(() => process.exit(0));
+});
+
+process.stdin.on("end", () => {
+  shutdownJobsWatcher();
+  setImmediate(() => process.exit(0));
+});
+
+process.stdin.on("close", () => {
+  shutdownJobsWatcher();
+});
```

Notes:
- This deliberately leaves the file-based job runner intact while turning channel notifications into an explicit opt-in (`MP_ENABLE_COMPLETION_NOTIFICATIONS=1`).
- The default model list becomes verified-only for Z.ai. Execution of unverified Z.ai models requires explicit `allow_unverified: true`.

## 3.8 Add `probe-zai-models-2026-04-28.mjs`

```diff
--- /dev/null
+++ b/C:/Users/isaac/.claude/multi-provider/probe-zai-models-2026-04-28.mjs
@@ -0,0 +1,177 @@
+import fs from "node:fs";
+import path from "node:path";
+
+const ROOT = path.resolve("C:/Users/isaac/.claude/multi-provider");
+const CONFIG_PATH = path.join(ROOT, "config.json");
+const SCAN_PATH = path.join(ROOT, "zai-model-scan.json");
+const MODELS_ENDPOINT = "https://api.z.ai/api/paas/v4/models";
+const INFERENCE_ENDPOINT = "https://api.z.ai/api/coding/paas/v4/chat/completions";
+const PROMPT = "Reply with exactly OK";
+const API_KEY = process.env.ZAI_API_KEY || process.env.Z_AI_API_KEY;
+
+if (!API_KEY) {
+  console.error("Missing ZAI_API_KEY or Z_AI_API_KEY");
+  process.exit(1);
+}
+
+function readJson(filePath, fallback) {
+  try {
+    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
+  } catch {
+    return fallback;
+  }
+}
+
+function writeJson(filePath, value) {
+  const tmp = `${filePath}.tmp`;
+  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
+  fs.renameSync(tmp, filePath);
+}
+
+function normalizeModelList(payload) {
+  const items = payload?.data || payload?.models || [];
+  const names = new Set();
+
+  for (const item of items) {
+    const id = item?.id || item?.model || item?.name;
+    if (typeof id === "string" && id.trim()) {
+      names.add(id.trim());
+    }
+  }
+
+  return [...names].sort((a, b) => a.localeCompare(b));
+}
+
+async function fetchModels() {
+  const response = await fetch(MODELS_ENDPOINT, {
+    method: "GET",
+    headers: {
+      authorization: `Bearer ${API_KEY}`
+    },
+    signal: AbortSignal.timeout(30000)
+  });
+
+  if (!response.ok) {
+    throw new Error(`Models endpoint failed: ${response.status} ${await response.text()}`);
+  }
+
+  return normalizeModelList(await response.json());
+}
+
+async function probeModel(model) {
+  const startedAt = new Date().toISOString();
+  try {
+    const response = await fetch(INFERENCE_ENDPOINT, {
+      method: "POST",
+      headers: {
+        authorization: `Bearer ${API_KEY}`,
+        "content-type": "application/json"
+      },
+      body: JSON.stringify({
+        model,
+        temperature: 0,
+        stream: false,
+        messages: [
+          { role: "user", content: PROMPT }
+        ]
+      }),
+      signal: AbortSignal.timeout(45000)
+    });
+
+    const text = await response.text();
+    if (!response.ok) {
+      return {
+        model,
+        ok: false,
+        startedAt,
+        completedAt: new Date().toISOString(),
+        error: `HTTP ${response.status}: ${text.slice(0, 1000)}`
+      };
+    }
+
+    const payload = JSON.parse(text);
+    const reply = payload?.choices?.[0]?.message?.content?.trim?.() || "";
+    const usage = payload?.usage || {};
+    return {
+      model,
+      ok: reply === "OK",
+      reply,
+      startedAt,
+      completedAt: new Date().toISOString(),
+      finish_reason: payload?.choices?.[0]?.finish_reason || null,
+      input_tokens: usage?.prompt_tokens ?? null,
+      output_tokens: usage?.completion_tokens ?? null
+    };
+  } catch (error) {
+    return {
+      model,
+      ok: false,
+      startedAt,
+      completedAt: new Date().toISOString(),
+      error: error.message
+    };
+  }
+}
+
+function summarize(configuredModels, discoveredModels, results) {
+  const configured = new Set(configuredModels);
+  const discovered = new Set(discoveredModels);
+  const resultMap = new Map(results.map((item) => [item.model, item]));
+
+  const missingFromConfig = discoveredModels.filter((model) => !configured.has(model));
+  const missingFromEndpoint = configuredModels.filter((model) => !discovered.has(model));
+  const passing = results.filter((item) => item.ok).map((item) => item.model);
+  const failing = results.filter((item) => !item.ok).map((item) => item.model);
+
+  return {
+    configuredCount: configuredModels.length,
+    discoveredCount: discoveredModels.length,
+    passingCount: passing.length,
+    failingCount: failing.length,
+    missingFromConfig,
+    missingFromEndpoint,
+    passing,
+    failing,
+    resultMap: Object.fromEntries(resultMap)
+  };
+}
+
+const config = readJson(CONFIG_PATH, { models: [] });
+const configuredZaiModels = (config.models || [])
+  .filter((entry) => entry.provider === "zai")
+  .map((entry) => entry.model)
+  .sort((a, b) => a.localeCompare(b));
+
+const previous = readJson(SCAN_PATH, { results: [] });
+const previousMap = new Map((previous.results || []).map((entry) => [entry.model, entry.ok === true]));
+
+const discoveredModels = await fetchModels();
+const results = [];
+for (const model of discoveredModels) {
+  const result = await probeModel(model);
+  results.push(result);
+  const marker = result.ok ? "PASS" : "FAIL";
+  console.log(`${marker}\t${model}${result.error ? `\t${result.error}` : ""}`);
+}
+
+results.sort((a, b) => a.model.localeCompare(b.model));
+
+const payload = {
+  scannedAt: new Date().toISOString(),
+  provider: "zai",
+  modelsEndpoint: MODELS_ENDPOINT,
+  inferenceEndpoint: INFERENCE_ENDPOINT,
+  prompt: PROMPT,
+  discoveredModels,
+  results
+};
+writeJson(SCAN_PATH, payload);
+
+const summary = summarize(configuredZaiModels, discoveredModels, results);
+const changed = results
+  .filter((entry) => previousMap.has(entry.model) && previousMap.get(entry.model) !== entry.ok)
+  .map((entry) => `${entry.model}: ${previousMap.get(entry.model) ? "PASS->FAIL" : "FAIL->PASS"}`);
+
+console.log("");
+console.log("Summary");
+console.log(`Configured Z.ai models: ${summary.configuredCount}`);
+console.log(`Discovered at endpoint: ${summary.discoveredCount}`);
+console.log(`Passing probes: ${summary.passingCount}`);
+console.log(`Failing probes: ${summary.failingCount}`);
+console.log(`Missing from config: ${summary.missingFromConfig.join(", ") || "(none)"}`);
+console.log(`Configured but missing at endpoint: ${summary.missingFromEndpoint.join(", ") || "(none)"}`);
+console.log(`State changes vs previous scan: ${changed.join(", ") || "(none)"}`);
```

# Section 4: Anthropic-OAuth-Safe-Touch Rules

Canonical rule set for future agents while native Anthropic OAuth is active:

- Never edit `C:/Users/isaac/.claude/settings.json`.
- Never edit `C:/Users/isaac/.claude/settings.local.json`.
- Never set `ANTHROPIC_BASE_URL` globally in shell profile, system env, `settings.json`, or `settings.local.json`.
- Never set `ANTHROPIC_API_KEY` globally in `settings.json` or `settings.local.json` for the purpose of steering Claude traffic; the proxy shim must stay per-process only.
- Never set or rewrite these model-routing keys globally in `settings.json` / `settings.local.json`:
  - `CLAUDE_CODE_SUBAGENT_MODEL`
  - `ANTHROPIC_DEFAULT_HAIKU_MODEL`
  - `ANTHROPIC_DEFAULT_SONNET_MODEL`
  - `ANTHROPIC_DEFAULT_OPUS_MODEL`
  - `ANTHROPIC_CUSTOM_MODEL_OPTION`
  - `ANTHROPIC_CUSTOM_MODEL_OPTION_NAME`
  - `ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION`
- Never point native Claude OAuth sessions at `http://127.0.0.1:18765` globally. The proxy URL is allowed only as a per-process env override for spawned proxy-backed children.
- Safe places to scope multi-provider changes:
  - `C:/Users/isaac/.claude/multi-provider/session-settings.json`
  - `C:/Users/isaac/.claude/multi-provider/main-session-state.json`
  - per-process env injection inside `child-session.mjs`
  - provider config inside `C:/Users/isaac/.claude/multi-provider/config.json`

# Section 5: Test Plan

## Anthropic (native OAuth child path)

```powershell
node --input-type=module -e "import('./child-session.mjs').then(async ({ runChild }) => { const r = await runChild('anthropic/claude-sonnet-4-6', 'Reply with exactly OK', process.cwd()); console.log(r.stdout || r.stderr); process.exit(r.code || 0); })"
```

Expected result: child exits `0` and prints `OK`.

## Z.ai (proxy alias path, explicitly covering the `mp-zai-glm-5-turbo` bug)

```powershell
$body = @{model='mp-zai-glm-5-turbo'; max_tokens=32; messages=@(@{role='user'; content='Reply with exactly OK'})} | ConvertTo-Json -Depth 6; curl.exe -sS http://127.0.0.1:18765/v1/messages -H "content-type: application/json" -H "anthropic-version: 2023-06-01" -H "x-api-key: local-proxy" -d $body
```

Expected result: JSON response with `content[0].text == "OK"` and no `No provider route` error in `server.log`.

## Codex (direct `codex-runner.mjs` path via child session)

```powershell
node --input-type=module -e "import('./child-session.mjs').then(async ({ runChild }) => { const r = await runChild('openai/gpt-5.4', 'Reply with exactly OK', process.cwd()); console.log(r.stdout || r.stderr); process.exit(r.code || 0); })"
```

Expected result: child exits `0`, prints `OK`, and no request hits the local proxy for this run.

# Section 6: Migration / Rollout Order

1. Apply `shared.mjs`, `config.json`, `ensure-proxy.mjs`, `child-session.mjs`, `generate-subagents.mjs`, `server.mjs`, `subagent-mcp.mjs`, and add `probe-zai-models-2026-04-28.mjs`.
2. Regenerate the generated artifacts:
   - `node C:/Users/isaac/.claude/multi-provider/generate-subagents.mjs`
3. Restart the proxy cleanly:
   - stop the current `server.mjs` process if running
   - let `ensure-proxy.mjs` start it again
4. Run the three smoke tests in Section 5.
5. Run the fresh Z.ai probe:
   - `node C:/Users/isaac/.claude/multi-provider/probe-zai-models-2026-04-28.mjs`
6. Review the new `zai-model-scan.json` and then flip `verified: true` only for models that passed.
7. Leave `MP_ENABLE_COMPLETION_NOTIFICATIONS` unset until the Telegram/stdio bug window is re-tested safely. Polling remains the default.

Rollback:

1. Restore the `.bak-20260428-002823-rehaul` files for every touched source file.
2. Delete `probe-zai-models-2026-04-28.mjs` if added.
3. Regenerate subagents again from the restored files:
   - `node C:/Users/isaac/.claude/multi-provider/generate-subagents.mjs`
4. Restart the proxy.

# Section 7: Re-Probe Script

```js title="C:/Users/isaac/.claude/multi-provider/probe-zai-models-2026-04-28.mjs"
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve("C:/Users/isaac/.claude/multi-provider");
const CONFIG_PATH = path.join(ROOT, "config.json");
const SCAN_PATH = path.join(ROOT, "zai-model-scan.json");
const MODELS_ENDPOINT = "https://api.z.ai/api/paas/v4/models";
const INFERENCE_ENDPOINT = "https://api.z.ai/api/coding/paas/v4/chat/completions";
const PROMPT = "Reply with exactly OK";
const API_KEY = process.env.ZAI_API_KEY || process.env.Z_AI_API_KEY;

if (!API_KEY) {
  console.error("Missing ZAI_API_KEY or Z_AI_API_KEY");
  process.exit(1);
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, value) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function normalizeModelList(payload) {
  const items = payload?.data || payload?.models || [];
  const names = new Set();

  for (const item of items) {
    const id = item?.id || item?.model || item?.name;
    if (typeof id === "string" && id.trim()) {
      names.add(id.trim());
    }
  }

  return [...names].sort((a, b) => a.localeCompare(b));
}

async function fetchModels() {
  const response = await fetch(MODELS_ENDPOINT, {
    method: "GET",
    headers: {
      authorization: `Bearer ${API_KEY}`
    },
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    throw new Error(`Models endpoint failed: ${response.status} ${await response.text()}`);
  }

  return normalizeModelList(await response.json());
}

async function probeModel(model) {
  const startedAt = new Date().toISOString();
  try {
    const response = await fetch(INFERENCE_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${API_KEY}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        stream: false,
        messages: [
          { role: "user", content: PROMPT }
        ]
      }),
      signal: AbortSignal.timeout(45000)
    });

    const text = await response.text();
    if (!response.ok) {
      return {
        model,
        ok: false,
        startedAt,
        completedAt: new Date().toISOString(),
        error: `HTTP ${response.status}: ${text.slice(0, 1000)}`
      };
    }

    const payload = JSON.parse(text);
    const reply = payload?.choices?.[0]?.message?.content?.trim?.() || "";
    const usage = payload?.usage || {};
    return {
      model,
      ok: reply === "OK",
      reply,
      startedAt,
      completedAt: new Date().toISOString(),
      finish_reason: payload?.choices?.[0]?.finish_reason || null,
      input_tokens: usage?.prompt_tokens ?? null,
      output_tokens: usage?.completion_tokens ?? null
    };
  } catch (error) {
    return {
      model,
      ok: false,
      startedAt,
      completedAt: new Date().toISOString(),
      error: error.message
    };
  }
}

function summarize(configuredModels, discoveredModels, results) {
  const configured = new Set(configuredModels);
  const discovered = new Set(discoveredModels);
  const resultMap = new Map(results.map((item) => [item.model, item]));

  const missingFromConfig = discoveredModels.filter((model) => !configured.has(model));
  const missingFromEndpoint = configuredModels.filter((model) => !discovered.has(model));
  const passing = results.filter((item) => item.ok).map((item) => item.model);
  const failing = results.filter((item) => !item.ok).map((item) => item.model);

  return {
    configuredCount: configuredModels.length,
    discoveredCount: discoveredModels.length,
    passingCount: passing.length,
    failingCount: failing.length,
    missingFromConfig,
    missingFromEndpoint,
    passing,
    failing,
    resultMap: Object.fromEntries(resultMap)
  };
}

const config = readJson(CONFIG_PATH, { models: [] });
const configuredZaiModels = (config.models || [])
  .filter((entry) => entry.provider === "zai")
  .map((entry) => entry.model)
  .sort((a, b) => a.localeCompare(b));

const previous = readJson(SCAN_PATH, { results: [] });
const previousMap = new Map((previous.results || []).map((entry) => [entry.model, entry.ok === true]));

const discoveredModels = await fetchModels();
const results = [];
for (const model of discoveredModels) {
  const result = await probeModel(model);
  results.push(result);
  const marker = result.ok ? "PASS" : "FAIL";
  console.log(`${marker}\t${model}${result.error ? `\t${result.error}` : ""}`);
}

results.sort((a, b) => a.model.localeCompare(b.model));

const payload = {
  scannedAt: new Date().toISOString(),
  provider: "zai",
  modelsEndpoint: MODELS_ENDPOINT,
  inferenceEndpoint: INFERENCE_ENDPOINT,
  prompt: PROMPT,
  discoveredModels,
  results
};
writeJson(SCAN_PATH, payload);

const summary = summarize(configuredZaiModels, discoveredModels, results);
const changed = results
  .filter((entry) => previousMap.has(entry.model) && previousMap.get(entry.model) !== entry.ok)
  .map((entry) => `${entry.model}: ${previousMap.get(entry.model) ? "PASS->FAIL" : "FAIL->PASS"}`);

console.log("");
console.log("Summary");
console.log(`Configured Z.ai models: ${summary.configuredCount}`);
console.log(`Discovered at endpoint: ${summary.discoveredCount}`);
console.log(`Passing probes: ${summary.passingCount}`);
console.log(`Failing probes: ${summary.failingCount}`);
console.log(`Missing from config: ${summary.missingFromConfig.join(", ") || "(none)"}`);
console.log(`Configured but missing at endpoint: ${summary.missingFromEndpoint.join(", ") || "(none)"}`);
console.log(`State changes vs previous scan: ${changed.join(", ") || "(none)"}`);
```
