import fs from "node:fs";
import path from "node:path";
import { CATALOG_PATH, buildManagedModelName, loadConfig } from "./shared.mjs";

const AGENTS_DIR = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "agents");
function renderAgent(modelConfig) {
  const name = buildManagedModelName(modelConfig.provider, modelConfig.model);
  const modelRef = `${modelConfig.provider}/${modelConfig.model}`;
  const tags = (modelConfig.tags || []).join(", ");
  const effort = modelConfig.effort || "medium";
  const body = [
    "---",
    `name: ${name}`,
    `description: General-purpose subagent pinned to ${modelConfig.name}. Use when the user explicitly asks for ${modelConfig.provider}, ${modelConfig.model}, or this exact model family. Use proactively when a task should run on this exact provider/model instead of Claude defaults.`,
    `model: ${modelRef}`,
    "background: true",
    `effort: ${effort}`,
    "---",
    "",
    `You are a general-purpose Claude Code subagent pinned to ${modelConfig.name}.`,
    "",
    "Priorities:",
    `- Stay on the exact configured model: \`${modelRef}\`.`,
    "- Act like a focused worker: inspect, execute, verify, and report back cleanly.",
    "- Use the tools you inherit from the parent session.",
    "",
    "Return concise, high-signal results with:",
    "- What you did",
    "- Files changed or commands run",
    "- Key findings or blockers",
    "",
    `Model notes: ${modelConfig.description}.`,
    tags ? `Tags: ${tags}.` : ""
  ].filter(Boolean).join("\n");

  return { name, content: `${body}\n` };
}

function main() {
  const config = loadConfig();
  const generatedAgents = [];
  const desiredNames = new Set();

  for (const modelConfig of config.models) {
    const { name, content } = renderAgent(modelConfig);
    desiredNames.add(`${name}.md`);
    const targetPath = path.join(AGENTS_DIR, `${name}.md`);
    fs.writeFileSync(targetPath, content, "utf8");
    generatedAgents.push({
      name,
      model: `${modelConfig.provider}/${modelConfig.model}`,
      provider: modelConfig.provider,
      upstreamModel: modelConfig.model,
      displayName: modelConfig.name,
      description: modelConfig.description,
      effort: modelConfig.effort || "medium",
      tags: modelConfig.tags || [],
      verified: modelConfig.verified !== false
    });
  }

  for (const entry of fs.readdirSync(AGENTS_DIR)) {
    if (!entry.startsWith(MANAGED_PREFIX) || !entry.endsWith(".md")) {
      continue;
    }
    if (!desiredNames.has(entry)) {
      fs.unlinkSync(path.join(AGENTS_DIR, entry));
    }
  }

  fs.writeFileSync(CATALOG_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    models: generatedAgents
  }, null, 2), "utf8");
}

main();
