import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve("C:\\Users\\isaac\\.claude\\multi-provider");
const CATALOG_PATH = path.join(ROOT_DIR, "catalog.json");
const SETTINGS_PATHS = [
  "C:\\Users\\isaac\\.claude\\settings.local.json",
  "C:\\Users\\isaac\\.claude\\settings.json"
];
const OUTPUT_PATH = path.join(ROOT_DIR, "zai-model-probe-2026-04-28.json");
const MESSAGES_URL = process.env.ZAI_MESSAGES_URL || "https://api.z.ai/api/anthropic/v1/messages";
const PROMPT = "Reply with exactly OK";
const REQUEST_TIMEOUT_MS = Number(process.env.ZAI_PROBE_TIMEOUT_MS || 45000);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
}

function readApiKey() {
  for (const filePath of SETTINGS_PATHS) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const env = readJson(filePath)?.env || {};
      if (env.ZAI_API_KEY) return env.ZAI_API_KEY;
      if (env.Z_AI_API_KEY) return env.Z_AI_API_KEY;
    } catch {}
  }
  return process.env.ZAI_API_KEY || process.env.Z_AI_API_KEY || "";
}

function loadCatalogModels() {
  const catalog = readJson(CATALOG_PATH);
  return (catalog.models || [])
    .filter((entry) => entry.provider === "zai")
    .map((entry) => ({
      name: entry.name,
      provider: entry.provider,
      modelRef: typeof entry.model === "string" && entry.model.includes("/")
        ? entry.model
        : `${entry.provider}/${entry.upstreamModel || entry.model}`,
      upstreamModel: entry.upstreamModel
        || (typeof entry.model === "string" ? entry.model.replace(/^zai\//, "") : ""),
      displayName: entry.displayName || entry.name,
      tags: entry.tags || []
    }));
}

async function probeModel(apiKey, entry) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(MESSAGES_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: entry.upstreamModel,
        max_tokens: 16,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: PROMPT
          }
        ]
      }),
      signal: controller.signal
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {}

    const reply = parsed?.content?.map((block) => block?.text || "").join("").trim() || "";
    return {
      name: entry.name,
      modelRef: entry.modelRef,
      upstreamModel: entry.upstreamModel,
      ok: response.ok && reply === "OK",
      httpStatus: response.status,
      reply,
      stopReason: parsed?.stop_reason || null,
      inputTokens: parsed?.usage?.input_tokens ?? null,
      outputTokens: parsed?.usage?.output_tokens ?? null,
      error: response.ok ? null : (parsed?.error?.message || rawText.slice(0, 1000))
    };
  } catch (error) {
    return {
      name: entry.name,
      modelRef: entry.modelRef,
      upstreamModel: entry.upstreamModel,
      ok: false,
      httpStatus: null,
      reply: "",
      stopReason: null,
      inputTokens: null,
      outputTokens: null,
      error: error.name === "AbortError"
        ? `Request timed out after ${REQUEST_TIMEOUT_MS}ms`
        : error.message
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const apiKey = readApiKey();
  if (!apiKey) {
    throw new Error("Missing ZAI API key in settings.local.json, settings.json, or process env.");
  }

  const catalog = readJson(CATALOG_PATH);
  const models = loadCatalogModels();
  const results = [];

  for (const entry of models) {
    process.stdout.write(`probing ${entry.upstreamModel}\n`);
    results.push(await probeModel(apiKey, entry));
  }

  const output = {
    probedAt: new Date().toISOString(),
    sourceCatalogGeneratedAt: catalog.generatedAt || null,
    inferenceEndpoint: MESSAGES_URL,
    prompt: PROMPT,
    totalCatalogModels: models.length,
    okCount: results.filter((result) => result.ok).length,
    failCount: results.filter((result) => !result.ok).length,
    results
  };

  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  process.stdout.write(`${OUTPUT_PATH}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
