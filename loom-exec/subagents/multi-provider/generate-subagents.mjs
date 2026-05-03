import fs from "node:fs";
import path from "node:path";
import { CATALOG_PATH, loadConfig, slugify } from "./shared.mjs";

const AGENTS_DIR = path.join(process.env.USERPROFILE || "C:\\Users\\isaac", ".claude", "agents");
const MANAGED_PREFIX = "mp-";
const LOOM_SUBAGENT_PREFIX = "loom-subagent-";
const EMIT_LEGACY_MP_ALIASES = process.env.LOOM_SUBAGENTS_LEGACY_MP_ALIASES !== "false";

function getAgentNames(modelConfig) {
  const providerSlug = slugify(modelConfig.provider);
  const modelSlug = slugify(modelConfig.model);
  return {
    loomSubagentName: `${LOOM_SUBAGENT_PREFIX}${providerSlug}-${modelSlug}`,
    legacyMpName: `${MANAGED_PREFIX}${providerSlug}-${modelSlug}`
  };
}

function getModelRef(modelConfig) {
  return modelConfig.provider === "anthropic"
    ? modelConfig.model
    : `${modelConfig.provider}/${modelConfig.model}`;
}

function renderAgentFile(modelConfig, fileName, canonicalName, modelRef, effort, tags) {
  const body = [
    "---",
    `name: ${fileName}`,
    `description: Loom subagent pinned to ${modelConfig.name}. Use when the user explicitly asks for ${modelConfig.provider}, ${modelConfig.model}, ${canonicalName}, or this exact model family. Use proactively when a task should run on this exact provider/model instead of Claude defaults.`,
    `model: ${modelRef}`,
    "background: true",
    `effort: ${effort}`,
    "---",
    "",
    `You are a loom subagent pinned to ${canonicalName} (${modelConfig.name}).`,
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

  return { name: fileName, content: `${body}\n` };
}

function renderAgent(modelConfig) {
  const { loomSubagentName, legacyMpName } = getAgentNames(modelConfig);
  const modelRef = getModelRef(modelConfig);
  const tags = (modelConfig.tags || []).join(", ");
  const effort = modelConfig.effort || "medium";
  const rendered = [
    renderAgentFile(modelConfig, loomSubagentName, loomSubagentName, modelRef, effort, tags)
  ];

  if (EMIT_LEGACY_MP_ALIASES) {
    rendered.push(
      renderAgentFile(modelConfig, legacyMpName, loomSubagentName, modelRef, effort, tags)
    );
  }

  return rendered;
}

function main() {
  const config = loadConfig();
  const generatedAgents = [];
  const desiredNames = new Set();

  for (const modelConfig of config.models) {
    const { loomSubagentName, legacyMpName } = getAgentNames(modelConfig);
    const renderedAgents = renderAgent(modelConfig);

    for (const renderedAgent of renderedAgents) {
      desiredNames.add(`${renderedAgent.name}.md`);
      const targetPath = path.join(AGENTS_DIR, `${renderedAgent.name}.md`);
      fs.writeFileSync(targetPath, renderedAgent.content, "utf8");
    }

    generatedAgents.push({
      name: loomSubagentName,
      loomSubagentName,
      legacyMpName,
      mpName: legacyMpName,
      model: `${modelConfig.provider}/${modelConfig.model}`,
      provider: modelConfig.provider,
      upstreamModel: modelConfig.model,
      displayName: modelConfig.name,
      description: modelConfig.description,
      effort: modelConfig.effort || "medium",
      tags: modelConfig.tags || []
    });
  }

  for (const entry of fs.readdirSync(AGENTS_DIR)) {
    const isManagedAgent =
      (entry.startsWith(MANAGED_PREFIX) || entry.startsWith(LOOM_SUBAGENT_PREFIX)) &&
      entry.endsWith(".md");
    if (!isManagedAgent) {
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

