import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import process from "node:process";
import { CATALOG_PATH } from "./shared.mjs";
import { runChild, readClaudeEnv } from "./child-session.mjs";

const ROOT_DIR = "C:\\Users\\isaac\\.claude\\multi-provider";
const JOBS_DIR = path.join(ROOT_DIR, "jobs");
const JOB_RUNNER = path.join(ROOT_DIR, "job-runner.mjs");
const INCLUDE_UNVERIFIED_MODELS = /^(1|true|yes)$/i.test(process.env.MPS_INCLUDE_UNVERIFIED_MODELS || "");

function writeMessage(message) {
  const json = JSON.stringify(message);
  process.stdout.write(json + "\n");
}

// ---------------------------------------------------------------------------
// Push notification machinery — emits notifications/claude/channel JSON-RPC
// messages when a tracked job flips to a terminal status. Mirrors the
// Loom channel adapter's notification shape so Claude Code renders it as a
// <channel source="multi-provider-subagents" ...> block in the live thread.
//
// Per-MCP-connection: this server process is spawned fresh for each Claude
// Code session, so the trackedJobIds Set scopes naturally to the session
// that called start_multi_provider_subagent. No global broadcast needed.
// ---------------------------------------------------------------------------

const trackedJobIds = new Set();
const notifiedJobIds = new Set();
let jobsWatcher = null;

function debugLog(msg) {
  try {
    process.stderr.write(`mps-mcp: ${msg}\n`);
  } catch {}
}

function buildNotificationContent(job) {
  const status = job.status || "unknown";
  const stdout = safeReadFile(job.stdoutPath).trim();
  const stderr = safeReadFile(job.stderrPath).trim();
  const result = trimForTool(stdout) || "(no stdout)";
  const summary = (stdout || stderr || job.runnerError || "").slice(0, 80).replace(/\s+/g, " ").trim();
  const lines = [
    "<task-notification>",
    `<task-id>${job.id}</task-id>`,
    `<status>${status}</status>`,
    `<model>${job.model || ""}</model>`,
    `<summary>${summary}</summary>`,
    "<result>",
    result,
    "</result>"
  ];
  if (job.exitCode !== null && job.exitCode !== undefined) {
    lines.push(`<exit-code>${job.exitCode}</exit-code>`);
  }
  if (stderr) {
    lines.push("<stderr>", trimForTool(stderr, 4000), "</stderr>");
  }
  if (job.runnerError) {
    lines.push(`<runner-error>${job.runnerError}</runner-error>`);
  }
  lines.push("</task-notification>");
  return lines.join("\n");
}

function emitJobNotification(job) {
  if (!job || !job.id) return;
  if (notifiedJobIds.has(job.id)) return;
  notifiedJobIds.add(job.id);
  trackedJobIds.delete(job.id);

  const content = buildNotificationContent(job);
  const meta = {
    chat_id: "mps",
    message_id: job.id,
    user: "mps",
    user_id: "mps",
    ts: job.completedAt || new Date().toISOString(),
    job_id: job.id,
    status: job.status || "unknown",
    model: job.model || "",
    exit_code: String(job.exitCode ?? "")
  };

  writeMessage({
    jsonrpc: "2.0",
    method: "notifications/claude/channel",
    params: {
      content,
      meta
    }
  });
  debugLog(`pushed notification for ${job.id} status=${job.status}`);
}

function checkJobFile(filePath) {
  try {
    if (!filePath.endsWith(".json")) return;
    const base = path.basename(filePath, ".json");
    if (!base.startsWith("mpjob_")) return;
    if (!trackedJobIds.has(base)) return;
    const raw = fs.readFileSync(filePath, "utf8");
    const job = JSON.parse(raw);
    if (job.status === "completed" || job.status === "failed" || job.status === "killed") {
      emitJobNotification(job);
    }
  } catch (err) {
    // file may be mid-write; ignore parse errors and rely on next event
  }
}

function ensureJobsWatcher() {
  if (jobsWatcher) return;
  ensureJobsDir();
  try {
    jobsWatcher = fs.watch(JOBS_DIR, { persistent: false }, (eventType, filename) => {
      if (!filename) return;
      const filenameStr = typeof filename === "string" ? filename : filename.toString();
      if (!filenameStr.endsWith(".json")) return;
      checkJobFile(path.join(JOBS_DIR, filenameStr));
    });
    debugLog(`watching ${JOBS_DIR}`);
  } catch (err) {
    debugLog(`fs.watch failed, falling back to polling: ${err.message}`);
    setInterval(() => {
      for (const id of trackedJobIds) {
        checkJobFile(path.join(JOBS_DIR, `${id}.json`));
      }
    }, 1500).unref?.();
  }
}

function trackJob(jobId) {
  if (!jobId) return;
  trackedJobIds.add(jobId);
  ensureJobsWatcher();
  // Defensive: in case the job already completed (terminal status reached
  // before the watcher armed), check immediately.
  checkJobFile(path.join(JOBS_DIR, `${jobId}.json`));
}

function readCatalog() {
  if (!fs.existsSync(CATALOG_PATH)) {
    return [];
  }
  const data = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  return data.models || [];
}

function normalizeCatalogModelRef(item) {
  if (!item) return "";
  if (typeof item.model === "string" && item.model.includes("/")) {
    return item.model;
  }
  return `${item.provider}/${item.upstreamModel || item.model}`;
}

function isCatalogEntryVerified(item) {
  if (!item) return false;
  // Anthropic + OpenAI are first-party; treat as verified by default.
  if (item.provider !== "zai") return true;
  return (item.tags || []).includes("verified");
}

function isCatalogEntryVisible(item) {
  return INCLUDE_UNVERIFIED_MODELS || isCatalogEntryVerified(item);
}

// Resolve mp-* catalog name OR provider/model ref to canonical provider/model.
// Throws if entry is unverified (unless override env var set).
function resolveRequestedModel(requestedModel) {
  const catalogEntry = readCatalog().find((item) =>
    item.name === requestedModel || normalizeCatalogModelRef(item) === requestedModel
  );

  if (!catalogEntry) {
    return requestedModel;
  }

  if (!isCatalogEntryVisible(catalogEntry)) {
    throw new Error(
      `Model '${requestedModel}' is in the catalog but is not verified. ` +
      "Set MPS_INCLUDE_UNVERIFIED_MODELS=1 to override."
    );
  }

  return normalizeCatalogModelRef(catalogEntry);
}

function buildListText() {
  const lines = [
    "Anthropic OAuth models:",
    "- sonnet",
    "- opus",
    "- haiku",
    ""
  ];

  const catalog = readCatalog().filter(isCatalogEntryVisible);
  const byProvider = new Map();
  for (const item of catalog) {
    if (!byProvider.has(item.provider)) {
      byProvider.set(item.provider, []);
    }
    byProvider.get(item.provider).push(item);
  }

  for (const [provider, items] of byProvider) {
    lines.push(`${provider}:`);
    for (const item of items) {
      lines.push(`- ${item.model} (${item.name}) via ${item.name.replace(/\s+/g, " ")}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

function ensureJobsDir() {
  fs.mkdirSync(JOBS_DIR, { recursive: true });
}

function jobFilePath(jobId) {
  return path.join(JOBS_DIR, `${jobId}.json`);
}

function readJob(jobId) {
  const filePath = jobFilePath(jobId);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJob(jobId, data) {
  ensureJobsDir();
  fs.writeFileSync(jobFilePath(jobId), JSON.stringify(data, null, 2), "utf8");
}

function safeReadFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return "";
  }
  return fs.readFileSync(filePath, "utf8");
}

function trimForTool(text, maxChars = 24000) {
  if (!text) {
    return "";
  }
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}\n\n[truncated ${text.length - maxChars} chars]`;
}

function createBackgroundJob(model, prompt, cwd) {
  const jobId = `mpjob_${crypto.randomBytes(8).toString("hex")}`;
  const job = {
    id: jobId,
    model,
    cwd,
    prompt,
    promptPreview: prompt.slice(0, 240),
    status: "queued",
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    exitCode: null,
    stdoutPath: null,
    stderrPath: null
  };
  writeJob(jobId, job);

  const child = spawn(process.execPath, [JOB_RUNNER, jobFilePath(jobId)], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      ...readClaudeEnv()
    },
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.unref();

  return readJob(jobId);
}

function formatJobStatus(job) {
  const lines = [
    `Job ID: ${job.id}`,
    `Model: ${job.model}`,
    `Status: ${job.status}`,
    `Created: ${job.createdAt}`
  ];

  if (job.startedAt) {
    lines.push(`Started: ${job.startedAt}`);
  }
  if (job.completedAt) {
    lines.push(`Completed: ${job.completedAt}`);
  }
  if (job.exitCode !== null && job.exitCode !== undefined) {
    lines.push(`Exit code: ${job.exitCode}`);
  }

  lines.push("", "Prompt preview:", job.promptPreview || "(empty)");
  return lines.join("\n");
}

function formatJobResult(job) {
  const stdout = trimForTool(safeReadFile(job.stdoutPath).trim());
  const stderr = trimForTool(safeReadFile(job.stderrPath).trim());
  const lines = [
    `Job ID: ${job.id}`,
    `Model: ${job.model}`,
    `Status: ${job.status}`
  ];

  if (job.exitCode !== null && job.exitCode !== undefined) {
    lines.push(`Exit code: ${job.exitCode}`);
  }

  lines.push("", "Output:", stdout || "(no stdout)");

  if (stderr) {
    lines.push("", "stderr:", stderr);
  }

  return lines.join("\n");
}

async function handleToolCall(id, params) {
  const name = params?.name;
  const args = params?.arguments || {};

  if (name === "list_multi_provider_models") {
    writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        content: [
          {
            type: "text",
            text: buildListText()
          }
        ]
      }
    });
    return;
  }

  if (name === "run_multi_provider_subagent") {
    const requestedModel = args.model;
    const prompt = args.prompt;
    const cwd = args.cwd || process.cwd();

    if (!requestedModel || !prompt) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: "Missing required arguments: model and prompt."
            }
          ]
        }
      });
      return;
    }

    let model;
    try {
      model = resolveRequestedModel(requestedModel);
    } catch (error) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: error.message
            }
          ]
        }
      });
      return;
    }

    const result = await runChild(model, prompt, cwd);
    const body = [
      `Model: ${model}`,
      `Exit code: ${result.code}`,
      "",
      "Output:",
      result.stdout || "(no stdout)"
    ];

    if (result.code !== 0 && result.stderr) {
      body.push("", "stderr:", result.stderr);
    }

    writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        isError: result.code !== 0,
        content: [
          {
            type: "text",
            text: body.join("\n")
          }
        ]
      }
    });
    return;
  }

  if (name === "start_multi_provider_subagent") {
    const requestedModel = args.model;
    const prompt = args.prompt;
    const cwd = args.cwd || process.cwd();

    if (!requestedModel || !prompt) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: "Missing required arguments: model and prompt."
            }
          ]
        }
      });
      return;
    }

    let model;
    try {
      model = resolveRequestedModel(requestedModel);
    } catch (error) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: error.message
            }
          ]
        }
      });
      return;
    }

    const job = createBackgroundJob(model, prompt, cwd);
    trackJob(job.id);
    writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        content: [
          {
            type: "text",
            text: [
              "Background subagent started.",
              formatJobStatus(job),
              "",
              "A <task-notification> block will be pushed to this session when the job finishes (no polling required).",
              "Use get_multi_provider_subagent_status or get_multi_provider_subagent_result with this job ID for manual checks."
            ].join("\n")
          }
        ]
      }
    });
    return;
  }

  if (name === "get_multi_provider_subagent_status") {
    const jobId = args.job_id;
    const job = jobId ? readJob(jobId) : null;

    if (!job) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown job ID: ${jobId || "(missing)"}`
            }
          ]
        }
      });
      return;
    }

    writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        content: [
          {
            type: "text",
            text: formatJobStatus(job)
          }
        ]
      }
    });
    return;
  }

  if (name === "get_multi_provider_subagent_result") {
    const jobId = args.job_id;
    const job = jobId ? readJob(jobId) : null;

    if (!job) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown job ID: ${jobId || "(missing)"}`
            }
          ]
        }
      });
      return;
    }

    if (job.status !== "completed" && job.status !== "failed") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: [
                "Job is still in progress.",
                formatJobStatus(job)
              ].join("\n\n")
            }
          ]
        }
      });
      return;
    }

    writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        isError: job.status === "failed",
        content: [
          {
            type: "text",
            text: formatJobResult(job)
          }
        ]
      }
    });
    return;
  }

  writeMessage({
    jsonrpc: "2.0",
    id,
    result: {
      isError: true,
      content: [
        {
          type: "text",
          text: `Unknown tool: ${name}`
        }
      ]
    }
  });
}

function handleMessage(message) {
  if (message.method === "initialize") {
    writeMessage({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: {
          tools: {},
          experimental: {
            "claude/channel": {}
          }
        },
        serverInfo: {
          name: "multi-provider-subagents",
          version: "0.2.0"
        }
      }
    });
    return;
  }

  if (message.method === "notifications/initialized") {
    return;
  }

  if (message.method === "tools/list") {
    writeMessage({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        tools: [
          {
            name: "list_multi_provider_models",
            description: "List the available Anthropic OAuth models and configured external multi-provider models.",
            inputSchema: {
              type: "object",
              properties: {},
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
                  description: "Model to run, for example sonnet, opus, haiku, zai/glm-5-turbo, or openai/gpt-4.1"
                },
                prompt: {
                  type: "string",
                  description: "Prompt to hand to the child worker"
                },
                cwd: {
                  type: "string",
                  description: "Working directory for the child worker"
                }
              },
              required: [
                "model",
                "prompt"
              ],
              additionalProperties: false
            }
          },
          {
            name: "start_multi_provider_subagent",
            description: "Start a child worker in the background and return immediately with a job ID.",
            inputSchema: {
              type: "object",
              properties: {
                model: {
                  type: "string",
                  description: "Model to run, for example sonnet, opus, haiku, zai/glm-5-turbo, or openai/gpt-4.1"
                },
                prompt: {
                  type: "string",
                  description: "Prompt to hand to the child worker"
                },
                cwd: {
                  type: "string",
                  description: "Working directory for the child worker"
                }
              },
              required: [
                "model",
                "prompt"
              ],
              additionalProperties: false
            }
          },
          {
            name: "get_multi_provider_subagent_status",
            description: "Check whether a background child worker is queued, running, completed, or failed.",
            inputSchema: {
              type: "object",
              properties: {
                job_id: {
                  type: "string",
                  description: "Job ID returned by start_multi_provider_subagent"
                }
              },
              required: [
                "job_id"
              ],
              additionalProperties: false
            }
          },
          {
            name: "get_multi_provider_subagent_result",
            description: "Fetch the final output for a background child worker once it completes.",
            inputSchema: {
              type: "object",
              properties: {
                job_id: {
                  type: "string",
                  description: "Job ID returned by start_multi_provider_subagent"
                }
              },
              required: [
                "job_id"
              ],
              additionalProperties: false
            }
          }
        ]
      }
    });
    return;
  }

  if (message.method === "tools/call") {
    handleToolCall(message.id, message.params);
    return;
  }

  if (message.id !== undefined) {
    writeMessage({
      jsonrpc: "2.0",
      id: message.id,
      error: {
        code: -32601,
        message: `Method not found: ${message.method}`
      }
    });
  }
}

let lineBuf = "";

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  lineBuf += chunk;

  let newlineIdx;
  while ((newlineIdx = lineBuf.indexOf("\n")) !== -1) {
    const line = lineBuf.slice(0, newlineIdx).replace(/\r$/, "");
    lineBuf = lineBuf.slice(newlineIdx + 1);
    if (line.length === 0) {
      continue;
    }
    handleMessage(JSON.parse(line));
  }
});
