import { loadConfig, resolveEnvValue } from "./shared.mjs";
import fs from "node:fs";
import path from "node:path";

const config = loadConfig();
const codexAuthPath = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".codex", "auth.json");

async function testProvider(name, provider) {
  if (!provider.enabled) {
    return { name, ok: false, reason: "disabled" };
  }

  try {
    if (provider.type === "codex-cli") {
      if (!fs.existsSync(codexAuthPath)) {
        return { name, ok: false, reason: "codex_auth_missing" };
      }
      const auth = JSON.parse(fs.readFileSync(codexAuthPath, "utf8"));
      const ok = auth?.auth_mode === "chatgpt" && !!auth?.tokens?.access_token;
      return { name, ok, reason: ok ? "codex_oauth_ok" : "codex_oauth_missing" };
    }

    const apiKey = resolveEnvValue(provider);
    if (!apiKey) {
      return { name, ok: false, reason: "missing_api_key" };
    }

    if (provider.type === "anthropic") {
      const response = await fetch(`${provider.baseUrl.replace(/\/$/, "")}/v1/messages/count_tokens`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "anthropic-version": "2023-06-01",
          "x-api-key": apiKey
        },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          messages: [{ role: "user", content: "ping" }]
        })
      });
      return { name, ok: response.ok, reason: response.ok ? "ok" : `http_${response.status}` };
    }

    if (provider.type === "openai-chat") {
      const response = await fetch(`${provider.baseUrl.replace(/\/$/, "")}/models`, {
        headers: {
          authorization: `Bearer ${apiKey}`
        }
      });
      return { name, ok: response.ok, reason: response.ok ? "ok" : `http_${response.status}` };
    }

    return { name, ok: false, reason: `unsupported_type_${provider.type}` };
  } catch (error) {
    return { name, ok: false, reason: error.message };
  }
}

const results = [];
for (const [name, provider] of Object.entries(config.providers)) {
  results.push(await testProvider(name, provider));
}

console.log(JSON.stringify(results, null, 2));
