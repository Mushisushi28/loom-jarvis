import fs from "node:fs";
import path from "node:path";

const SETTINGS_PATH = "C:\\Users\\isaac\\.claude\\settings.json";
const OUTPUT_PATH = "C:\\Users\\isaac\\.claude\\multi-provider\\zai-model-scan.json";
const MODELS_URL = "https://api.z.ai/api/paas/v4/models";
const MESSAGES_URL = "https://api.z.ai/api/anthropic/v1/messages";
const PROMPT = "Reply with exactly OK";

function readApiKey() {
  const settings = JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8"));
  return settings?.env?.ZAI_API_KEY || settings?.env?.Z_AI_API_KEY || process.env.ZAI_API_KEY || process.env.Z_AI_API_KEY || "";
}

async function main() {
  const apiKey = readApiKey();
  if (!apiKey) {
    throw new Error("Missing ZAI API key.");
  }

  const modelsResponse = await fetch(MODELS_URL, {
    headers: {
      Authorization: `Bearer ${apiKey}`
    }
  });
  if (!modelsResponse.ok) {
    throw new Error(`Model scan failed: ${modelsResponse.status} ${await modelsResponse.text()}`);
  }

  const modelsBody = await modelsResponse.json();
  const results = [];

  for (const model of modelsBody.data || []) {
    try {
      const response = await fetch(MESSAGES_URL, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model: model.id,
          max_tokens: 32,
          messages: [
            {
              role: "user",
              content: PROMPT
            }
          ]
        })
      });

      const body = await response.json();
      if (!response.ok) {
        results.push({
          model: model.id,
          ok: false,
          error: JSON.stringify(body)
        });
        continue;
      }

      results.push({
        model: model.id,
        ok: true,
        reply: body?.content?.[0]?.text || "",
        stop_reason: body?.stop_reason || null,
        input_tokens: body?.usage?.input_tokens ?? null,
        output_tokens: body?.usage?.output_tokens ?? null
      });
    } catch (error) {
      results.push({
        model: model.id,
        ok: false,
        error: error.message
      });
    }
  }

  const output = {
    scannedAt: new Date().toISOString(),
    provider: "zai",
    modelsEndpoint: MODELS_URL,
    inferenceEndpoint: MESSAGES_URL,
    prompt: PROMPT,
    results
  };

  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  process.stdout.write(`${OUTPUT_PATH}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
