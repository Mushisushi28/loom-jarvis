import fs from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import {
  CATALOG_PATH,
  PROXY_STATE_PATH,
  estimateTokensFromJson,
  flattenTextContent,
  getSessionModelOverride,
  loadConfig,
  logLine,
  readJsonFile,
  resolveEnvValue
} from "./shared.mjs";

const __dirname = new URL(".", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const CODEX_RUNNER = path.join(__dirname, "codex-runner.mjs");
const PROXY_VERSION = "loom-proxy@1.1.0-bulletproof";
const PROXY_STATS_PATH = path.join(__dirname, "proxy-stats.json");

process.on("uncaughtException", (error) => {
  logLine("uncaught_exception", {
    message: error?.message || String(error),
    stack: error?.stack || null
  });
});

process.on("unhandledRejection", (reason) => {
  logLine("unhandled_rejection", {
    message: reason?.message || String(reason),
    stack: reason?.stack || null
  });
});

process.on("exit", (code) => {
  logLine("proxy_exit", { code });
});

function json(res, statusCode, value) {
  if (res.headersSent) {
    logLine("headers_already_sent_suppressed", { statusCode, value });
    if (!res.writableEnded) res.end();
    return;
  }
  const body = JSON.stringify(value);
  res.writeHead(statusCode, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function createAnthropicError(type, message, status = 400) {
  return { status, body: { type: "error", error: { type, message } } };
}

function requestId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  return body ? JSON.parse(body) : {};
}

// ---------------------------------------------------------------------------
// Per-model max_tokens clamping
// ---------------------------------------------------------------------------

function buildCeilingMap(models) {
  const map = {};
  for (const entry of models || []) {
    if (entry.provider && entry.model && entry.maxOutputTokens) {
      const key = `${entry.provider}/${entry.model}`;
      map[key] = entry.maxOutputTokens;
    }
  }
  return map;
}

function clampMaxTokens(modelId, requestedMax) {
  const ceiling = MODEL_CEILINGS[modelId];
  if (!ceiling) return requestedMax;
  if (!requestedMax || requestedMax > ceiling) {
    if (requestedMax > ceiling) {
      console.error("[proxy] clamped max_tokens: " + requestedMax + " -> " + ceiling + " for " + modelId);
    }
    return ceiling;
  }
  return requestedMax;
}

// ---------------------------------------------------------------------------

// Catalog name → target lookup map; populated in main() and refreshed lazily
// when an mp-* catalog name misses (handles freshly-generated entries without
// requiring a proxy restart).
const CATALOG_NAME_MAP = {};

function assertNotGlobalProxyPollution() {
  const baseUrl = process.env.ANTHROPIC_BASE_URL;
  if (!baseUrl) {
    return;
  }

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error(`Invalid ANTHROPIC_BASE_URL: ${baseUrl}`);
  }

  if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
    throw new Error(
      "Refusing to start multi-provider proxy because ANTHROPIC_BASE_URL points to " +
      parsed.hostname + ". This indicates global Claude env pollution and will break " +
      "Anthropic OAuth. Remove the override from ~/.claude/settings.json or " +
      "~/.claude/settings.local.json and keep proxy routing scoped to child processes only."
    );
  }
}

function loadCatalogNameMap() {
  try {
    if (!fs.existsSync(CATALOG_PATH)) return;
    const data = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
    for (const entry of data.models || []) {
      if (entry.name && entry.model) {
        CATALOG_NAME_MAP[entry.name] = entry.model;
      }
    }
  } catch (err) {
    logLine("catalog_name_map_load_error", { message: err.message });
  }
}

function resolveTarget(config, requestedModel) {
  if (!requestedModel) {
    throw new Error("Missing model");
  }

  // mp-* prefix == generated subagent catalog name (e.g. "mp-zai-glm-5-turbo").
  // Look up the underlying provider/model in the catalog. If the name is missing
  // from the in-memory map, refresh once (handles new entries added after start).
  let catalogResolved = null;
  if (requestedModel.startsWith("mp-")) {
    catalogResolved = CATALOG_NAME_MAP[requestedModel];
    if (!catalogResolved) {
      loadCatalogNameMap();
      catalogResolved = CATALOG_NAME_MAP[requestedModel];
    }
  }

  const explicit = catalogResolved
    || (requestedModel.includes("/") ? requestedModel : config.aliases[requestedModel]);
  const routed = explicit || requestedModel;

  if (routed.includes("/")) {
    const slashIndex = routed.indexOf("/");
    const provider = routed.slice(0, slashIndex);
    let model = routed.slice(slashIndex + 1);
    // Defense-in-depth: slugification turns "glm-4.5" into "glm-4-5".
    // Z.ai expects dotted model codes, not dashed. Normalize back.
    if (provider === "zai" && model.includes("-")) {
      model = model.replace(/(\d)-(\d)/g, "$1.$2");
    }
    return { provider, model, requestedModel };
  }

  if (requestedModel.startsWith("claude-")) {
    return { provider: "anthropic", model: requestedModel, requestedModel };
  }

  throw new Error(`No provider route for model '${requestedModel}'`);
}

function getHeaderValue(req, headerName) {
  const value = req.headers[headerName];
  if (Array.isArray(value)) {
    return value[0] || "";
  }
  return value || "";
}

function getEffectiveRequestedModel(req, requestedModel) {
  const sessionId = getHeaderValue(req, "x-claude-code-session-id");
  if (!sessionId || !requestedModel) {
    return {
      sessionId,
      effectiveRequestedModel: requestedModel,
      sessionOverride: null
    };
  }

  const sessionOverride = getSessionModelOverride(sessionId);
  if (!sessionOverride?.activeMainModel) {
    return {
      sessionId,
      effectiveRequestedModel: requestedModel,
      sessionOverride: null
    };
  }

  return {
    sessionId,
    effectiveRequestedModel: sessionOverride.activeMainModel,
    sessionOverride
  };
}

function buildForwardHeaders(req, provider, upstreamApiKey) {
  const headers = {
    "content-type": "application/json",
    "user-agent": "claude-code-multi-provider/0.1.0"
  };

  for (const [key, value] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if ([
      "anthropic-version",
      "anthropic-beta",
      "anthropic-dangerous-direct-browser-access",
      "x-claude-code-session-id",
      "x-app"
    ].includes(lower)) {
      headers[lower] = value;
    }
  }

  if (provider.type === "anthropic") {
    if (upstreamApiKey) {
      headers["x-api-key"] = upstreamApiKey;
    } else {
      // Pass through the incoming authorization header (OAuth token) when
      // no provider-level API key is configured.
      const incomingAuth = getHeaderValue(req, "authorization");
      const incomingKey = getHeaderValue(req, "x-api-key");
      if (incomingAuth) {
        headers.authorization = incomingAuth;
      } else if (incomingKey && incomingKey !== "local-proxy") {
        headers["x-api-key"] = incomingKey;
      }
    }
  } else if (provider.type === "openai-chat") {
    headers.authorization = `Bearer ${upstreamApiKey}`;
  }

  return headers;
}

function normalizeUpstreamApiKey(provider, rawApiKey) {
  if (!rawApiKey) {
    return "";
  }
  if (provider.type === "anthropic" && rawApiKey === "local-proxy") {
    return "";
  }
  return rawApiKey;
}

function normalizeSystemPrompt(system) {
  if (!system) {
    return "";
  }
  if (typeof system === "string") {
    return system;
  }
  if (Array.isArray(system)) {
    return system.map((block) => block?.text || "").join("\n");
  }
  return "";
}

function toOpenAiContentBlocks(blocks) {
  const parts = [];
  for (const block of blocks || []) {
    if (!block || block.type === "thinking" || block.type === "redacted_thinking") {
      continue;
    }
    if (block.type === "text") {
      parts.push({ type: "text", text: block.text || "" });
      continue;
    }
    if (block.type === "image" && block.source?.type === "base64") {
      const mediaType = block.source.media_type || "image/png";
      parts.push({
        type: "image_url",
        image_url: {
          url: `data:${mediaType};base64,${block.source.data}`
        }
      });
    }
  }
  if (parts.length === 1 && parts[0].type === "text") {
    return parts[0].text;
  }
  return parts;
}

function toolResultToString(block) {
  if (typeof block.content === "string") {
    return block.content;
  }
  if (Array.isArray(block.content)) {
    return block.content.map((part) => {
      if (part?.type === "text") {
        return part.text || "";
      }
      return JSON.stringify(part);
    }).join("\n");
  }
  return JSON.stringify(block.content ?? "");
}

function anthropicToOpenAiMessages(body) {
  const messages = [];
  const system = normalizeSystemPrompt(body.system);
  if (system) {
    messages.push({ role: "system", content: system });
  }

  for (const message of body.messages || []) {
    const blocks = Array.isArray(message.content) ? message.content : [{ type: "text", text: String(message.content || "") }];

    if (message.role === "user") {
      let pending = [];
      for (const block of blocks) {
        if (block?.type === "tool_result") {
          if (pending.length) {
            messages.push({ role: "user", content: toOpenAiContentBlocks(pending) });
            pending = [];
          }
          messages.push({
            role: "tool",
            tool_call_id: block.tool_use_id,
            content: toolResultToString(block)
          });
          continue;
        }
        pending.push(block);
      }
      if (pending.length) {
        messages.push({ role: "user", content: toOpenAiContentBlocks(pending) });
      }
      continue;
    }

    if (message.role === "assistant") {
      const textBlocks = [];
      const toolCalls = [];
      for (const block of blocks) {
        if (block?.type === "tool_use") {
          toolCalls.push({
            id: block.id || requestId("call"),
            type: "function",
            function: {
              name: block.name,
              arguments: JSON.stringify(block.input || {})
            }
          });
          continue;
        }
        if (block?.type === "text") {
          textBlocks.push(block);
        }
      }
      const assistantMessage = {
        role: "assistant",
        content: textBlocks.length ? toOpenAiContentBlocks(textBlocks) : ""
      };
      if (toolCalls.length) {
        assistantMessage.tool_calls = toolCalls;
      }
      messages.push(assistantMessage);
    }
  }

  return messages;
}

function anthropicToolsToOpenAiTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) {
    return undefined;
  }
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description || "",
      parameters: tool.input_schema || { type: "object", properties: {}, additionalProperties: true }
    }
  }));
}

function anthropicToOpenAiRequest(target, body) {
  const fullModelId = `${target.provider}/${target.model}`;
  const request = {
    model: target.model,
    messages: anthropicToOpenAiMessages(body),
    stream: true
  };

  if (body.max_tokens) {
    request.max_tokens = clampMaxTokens(fullModelId, body.max_tokens);
  }
  if (typeof body.temperature === "number") {
    request.temperature = body.temperature;
  }

  const tools = anthropicToolsToOpenAiTools(body.tools);
  if (tools) {
    request.tools = tools;
    request.tool_choice = "auto";
  }

  return request;
}

function openAiResponseToAnthropicMessage(requestModel, upstreamModel, responseBody, requestBody) {
  const choice = responseBody?.choices?.[0] || {};
  const message = choice.message || {};
  const content = [];

  if (typeof message.content === "string" && message.content) {
    content.push({ type: "text", text: message.content });
  } else if (Array.isArray(message.content)) {
    const text = flattenTextContent(message.content);
    if (text) {
      content.push({ type: "text", text });
    }
  }

  for (const toolCall of message.tool_calls || []) {
    let parsedInput = {};
    try {
      parsedInput = toolCall.function?.arguments ? JSON.parse(toolCall.function.arguments) : {};
    } catch {
      parsedInput = {};
    }
    content.push({
      type: "tool_use",
      id: toolCall.id || requestId("toolu"),
      name: toolCall.function?.name || "tool",
      input: parsedInput
    });
  }

  const finishReason = choice.finish_reason === "tool_calls"
    ? "tool_use"
    : choice.finish_reason === "length"
      ? "max_tokens"
      : "end_turn";

  return {
    id: requestId("msg"),
    type: "message",
    role: "assistant",
    model: requestModel || upstreamModel,
    content,
    stop_reason: finishReason,
    stop_sequence: null,
    usage: {
      input_tokens: responseBody?.usage?.prompt_tokens ?? estimateTokensFromJson(requestBody),
      output_tokens: responseBody?.usage?.completion_tokens ?? estimateTokensFromJson(content)
    }
  };
}

function writeSseEvent(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function anthropicMessageToSse(res, message) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });

  writeSseEvent(res, "message_start", {
    type: "message_start",
    message: {
      id: message.id,
      type: "message",
      role: "assistant",
      model: message.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: message.usage?.input_tokens ?? 0,
        output_tokens: 0
      }
    }
  });

  message.content.forEach((block, index) => {
    if (block.type === "text") {
      writeSseEvent(res, "content_block_start", {
        type: "content_block_start",
        index,
        content_block: { type: "text", text: "" }
      });
      writeSseEvent(res, "content_block_delta", {
        type: "content_block_delta",
        index,
        delta: { type: "text_delta", text: block.text || "" }
      });
      writeSseEvent(res, "content_block_stop", {
        type: "content_block_stop",
        index
      });
      return;
    }

    if (block.type === "tool_use") {
      writeSseEvent(res, "content_block_start", {
        type: "content_block_start",
        index,
        content_block: {
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: {}
        }
      });
      writeSseEvent(res, "content_block_delta", {
        type: "content_block_delta",
        index,
        delta: {
          type: "input_json_delta",
          partial_json: JSON.stringify(block.input || {})
        }
      });
      writeSseEvent(res, "content_block_stop", {
        type: "content_block_stop",
        index
      });
    }
  });

  writeSseEvent(res, "message_delta", {
    type: "message_delta",
    delta: {
      stop_reason: message.stop_reason,
      stop_sequence: null
    },
    usage: {
      input_tokens: message.usage?.input_tokens ?? 0,
      output_tokens: message.usage?.output_tokens ?? 0
    }
  });
  writeSseEvent(res, "message_stop", { type: "message_stop" });
  res.end();
}

async function proxyAnthropic(req, res, target, provider, requestBody, config) {
  const apiKey = normalizeUpstreamApiKey(provider, resolveEnvValue(provider));
  // Allow pass-through when no provider API key is configured but the
  // incoming request carries its own auth (OAuth token or x-api-key).
  if (!apiKey) {
    const incomingAuth = getHeaderValue(req, "authorization");
    const incomingKey = getHeaderValue(req, "x-api-key");
    if (!incomingAuth && !incomingKey) {
      const err = createAnthropicError("authentication_error", `Missing API key for provider '${target.provider}'`, 401);
      return json(res, err.status, err.body);
    }
  }

  const upstreamUrl = `${provider.baseUrl.replace(/\/$/, "")}/v1/messages${new URL(req.url, "http://localhost").search || ""}`;
  const fullModelId = `${target.provider}/${target.model}`;
  const upstreamBody = {
    ...requestBody,
    model: target.model,
    max_tokens: clampMaxTokens(fullModelId, requestBody.max_tokens)
  };
  const upstream = await fetch(upstreamUrl, {
    method: "POST",
    headers: buildForwardHeaders(req, provider, apiKey),
    body: JSON.stringify(upstreamBody),
    signal: AbortSignal.timeout(config.proxy.timeoutMs || 300000)
  });

  res.writeHead(upstream.status, {
    "content-type": upstream.headers.get("content-type") || "application/json"
  });

  if (!upstream.body) {
    res.end();
    return;
  }

  try {
    for await (const chunk of upstream.body) {
      res.write(chunk);
    }
  } catch (err) {
    logLine("proxy_anthropic_stream_error", { message: err.message });
  } finally {
    if (!res.writableEnded) res.end();
  }
}

/**
 * Translate an OpenAI finish_reason string to an Anthropic stop_reason.
 */
function openAiFinishToAnthropicStop(finishReason) {
  if (finishReason === "tool_calls") return "tool_use";
  if (finishReason === "length") return "max_tokens";
  if (finishReason === "stop") return "end_turn";
  return "end_turn";
}

/**
 * Stream-translate an OpenAI SSE response into Anthropic SSE events.
 *
 * The upstream fetch must have been made with stream:true. The response body
 * is an async iterable of chunks in text/event-stream format. Each SSE data
 * line is parsed, translated to the corresponding Anthropic event, and
 * written to `res` immediately.
 */
async function streamOpenAiToAnthropicSse(res, upstream, target, requestBody) {
  const msgId = requestId("msg");
  const model = target.requestedModel || target.model;
  const inputTokenEstimate = estimateTokensFromJson(requestBody);

  // Write SSE response headers
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });

  // Emit message_start
  writeSseEvent(res, "message_start", {
    type: "message_start",
    message: {
      id: msgId,
      type: "message",
      role: "assistant",
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: inputTokenEstimate,
        output_tokens: 0
      }
    }
  });

  // State tracking across SSE chunks
  let contentIndex = 0;       // Next Anthropic content block index
  let textBlockOpen = false;   // Whether a text content_block is currently open
  let outputTokens = 0;
  let finishReason = null;

  // Tool call accumulation state â€” keyed by tool call index within the
  // OpenAI delta. Each entry: { id, name, argBuf, blockIndex, started }
  const toolCalls = new Map();

  // Buffer for incomplete SSE lines across chunk boundaries
  let lineBuf = "";

  function ensureTextBlockOpen() {
    if (!textBlockOpen) {
      writeSseEvent(res, "content_block_start", {
        type: "content_block_start",
        index: contentIndex,
        content_block: { type: "text", text: "" }
      });
      textBlockOpen = true;
    }
  }

  function closeTextBlock() {
    if (textBlockOpen) {
      writeSseEvent(res, "content_block_stop", {
        type: "content_block_stop",
        index: contentIndex
      });
      contentIndex++;
      textBlockOpen = false;
    }
  }

  function processToolCallDelta(tcDelta) {
    const idx = tcDelta.index ?? 0;
    let tc = toolCalls.get(idx);

    if (!tc) {
      // First delta for this tool call â€” we get id and function.name here
      tc = {
        id: tcDelta.id || requestId("toolu"),
        name: tcDelta.function?.name || "",
        argBuf: "",
        blockIndex: contentIndex,
        started: false
      };
      toolCalls.set(idx, tc);
      contentIndex++;
    }

    // Accumulate name if it arrives in pieces (unlikely but defensive)
    if (tcDelta.function?.name && !tc.started) {
      tc.name = tcDelta.function.name;
    }

    // Emit content_block_start on first delta that has enough info
    if (!tc.started) {
      // Close any open text block first
      closeTextBlock();
      writeSseEvent(res, "content_block_start", {
        type: "content_block_start",
        index: tc.blockIndex,
        content_block: {
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: {}
        }
      });
      tc.started = true;
    }

    // Stream argument fragments
    if (tcDelta.function?.arguments) {
      tc.argBuf += tcDelta.function.arguments;
      writeSseEvent(res, "content_block_delta", {
        type: "content_block_delta",
        index: tc.blockIndex,
        delta: {
          type: "input_json_delta",
          partial_json: tcDelta.function.arguments
        }
      });
    }
  }

  function closeAllToolCalls() {
    for (const [, tc] of toolCalls) {
      if (tc.started) {
        writeSseEvent(res, "content_block_stop", {
          type: "content_block_stop",
          index: tc.blockIndex
        });
      }
    }
  }

  function handleParsedChunk(parsed) {
    const choice = parsed.choices?.[0];
    if (!choice) {
      // Could be a usage-only final chunk
      if (parsed.usage) {
        outputTokens = parsed.usage.completion_tokens || outputTokens;
      }
      return;
    }

    const delta = choice.delta || {};

    // Text content delta
    if (delta.content) {
      ensureTextBlockOpen();
      writeSseEvent(res, "content_block_delta", {
        type: "content_block_delta",
        index: contentIndex,
        delta: { type: "text_delta", text: delta.content }
      });
    }

    // Tool call deltas
    if (delta.tool_calls) {
      // If we had a text block open and now tools are starting, close text first
      // (closeTextBlock is called inside processToolCallDelta on first tool delta)
      for (const tcDelta of delta.tool_calls) {
        processToolCallDelta(tcDelta);
      }
    }

    // Finish reason
    if (choice.finish_reason) {
      finishReason = choice.finish_reason;
    }

    // Usage in the final chunk
    if (parsed.usage) {
      outputTokens = parsed.usage.completion_tokens || outputTokens;
    }
  }

  // Read the upstream SSE stream
  const decoder = new TextDecoder();
  try {
    for await (const rawChunk of upstream.body) {
      const text = decoder.decode(rawChunk, { stream: true });
      lineBuf += text;

      // Process complete lines
      const lines = lineBuf.split("\n");
      // Last element may be incomplete â€” keep it in the buffer
      lineBuf = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) {
          // Empty line or SSE comment â€” skip
          continue;
        }
        if (trimmed === "data: [DONE]") {
          continue;
        }
        if (trimmed.startsWith("data: ")) {
          const jsonStr = trimmed.slice(6);
          try {
            const parsed = JSON.parse(jsonStr);
            handleParsedChunk(parsed);
          } catch (e) {
            logLine("openai_sse_parse_error", { error: e.message, raw: jsonStr.slice(0, 200) });
          }
        }
      }
    }
  } catch (err) {
    logLine("openai_sse_stream_error", { message: err.message });
  }

  // Process any remaining data in the line buffer
  if (lineBuf.trim()) {
    const trimmed = lineBuf.trim();
    if (trimmed.startsWith("data: ") && trimmed !== "data: [DONE]") {
      try {
        const parsed = JSON.parse(trimmed.slice(6));
        handleParsedChunk(parsed);
      } catch (e) {
        logLine("openai_sse_parse_error", { error: e.message, raw: trimmed.slice(0, 200) });
      }
    }
  }

  // Close any open blocks
  closeTextBlock();
  closeAllToolCalls();

  // Emit message_delta with stop_reason and usage
  const stopReason = openAiFinishToAnthropicStop(finishReason);
  writeSseEvent(res, "message_delta", {
    type: "message_delta",
    delta: {
      stop_reason: stopReason,
      stop_sequence: null
    },
    usage: {
      input_tokens: inputTokenEstimate,
      output_tokens: outputTokens
    }
  });

  writeSseEvent(res, "message_stop", { type: "message_stop" });
  res.end();
}

async function proxyOpenAi(req, res, target, provider, requestBody, config) {
  const apiKey = resolveEnvValue(provider);
  if (!apiKey) {
    const err = createAnthropicError("authentication_error", `Missing API key for provider '${target.provider}'`, 401);
    return json(res, err.status, err.body);
  }

  const upstreamRequest = anthropicToOpenAiRequest(target, requestBody);

  // Non-streaming callers: if the downstream client explicitly asked for
  // stream:false, honour that by requesting non-streaming from upstream too.
  const clientWantsStream = requestBody.stream !== false;
  if (!clientWantsStream) {
    upstreamRequest.stream = false;
  }

  // Force non-streaming upstream for zai provider (the streaming translator hits
  // a K.input_tokens crash in claude.exe on tool-heavy multi-turn agents).
  // Buffered-then-fake-SSE matches pre-2026-04-16 behaviour.
  const forceBufferedUpstream = target.provider === 'zai';
  if (forceBufferedUpstream) {
    upstreamRequest.stream = false;
  }

  const upstream = await fetch(`${provider.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: buildForwardHeaders(req, provider, apiKey),
    body: JSON.stringify(upstreamRequest),
    signal: AbortSignal.timeout(config.proxy.timeoutMs || 300000)
  });

  // --- Non-streaming path (client explicitly sent stream:false, OR zai forced buffered) ---
  if (!clientWantsStream || forceBufferedUpstream) {
    const responseText = await upstream.text();
    if (!upstream.ok) {
      return json(res, upstream.status, {
        type: "error",
        error: {
          type: "api_error",
          message: responseText
        }
      });
    }

    const responseBody = JSON.parse(responseText);
    const anthropicMessage = openAiResponseToAnthropicMessage(target.requestedModel, target.model, responseBody, requestBody);
    // If client asked for streaming but we buffered upstream (zai case), emit fake SSE.
    if (clientWantsStream) {
      return anthropicMessageToSse(res, anthropicMessage);
    }
    return json(res, 200, anthropicMessage);
  }

  // --- Streaming path (default) ---
  if (!upstream.ok) {
    // On upstream error, read the error body and return as JSON
    const errorText = await upstream.text();
    return json(res, upstream.status, {
      type: "error",
      error: {
        type: "api_error",
        message: errorText
      }
    });
  }

  if (!upstream.body) {
    // Edge case: 200 but no body
    const err = createAnthropicError("api_error", "Upstream returned empty body", 502);
    return json(res, err.status, err.body);
  }

  // Stream-translate OpenAI SSE -> Anthropic SSE
  await streamOpenAiToAnthropicSse(res, upstream, target, requestBody);
}

function handleCountTokens(res, body) {
  json(res, 200, {
    input_tokens: estimateTokensFromJson(body)
  });
}

function loadProxyStats() {
  const today = new Date().toISOString().slice(0, 10);
  const stats = readJsonFile(PROXY_STATS_PATH, {
    version: "1.1.0-bulletproof",
    restartHistory: [],
    restartsToday: 0,
    lastResetDate: today
  });

  if (stats.lastResetDate !== today) {
    stats.lastResetDate = today;
    stats.restartsToday = 0;
    stats.restartHistory = [];
  }

  return stats;
}

function writeState(config, startedAt) {
  const state = {
    pid: process.pid,
    port: config.proxy.port,
    startedAt
  };
  fs.writeFileSync(PROXY_STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}


function extractPromptFromAnthropicBody(body) {
  const parts = [];
  for (const msg of body.messages || []) {
    const role = msg.role;
    const blocks = Array.isArray(msg.content) ? msg.content : [{ type: "text", text: String(msg.content || "") }];
    for (const block of blocks) {
      if (block && block.type === "text" && block.text) {
        parts.push(block.text);
      } else if (block && block.type === "tool_result") {
        let resultText = "";
        if (typeof block.content === "string") {
          resultText = block.content;
        } else if (Array.isArray(block.content)) {
          resultText = block.content.map(p => p?.text || JSON.stringify(p)).join("\n");
        } else {
          resultText = JSON.stringify(block.content ?? "");
        }
        parts.push("[Tool Result]: " + resultText);
      } else if (block && block.type === "tool_use") {
        parts.push("[Tool Call " + block.name + "]: " + JSON.stringify(block.input || {}));
      }
    }
  }
  return parts.join("\n\n");
}

async function proxyCodexCli(req, res, target, body) {
  const prompt = extractPromptFromAnthropicBody(body);
  if (!prompt.trim()) {
    const err = createAnthropicError("invalid_request_error", "No prompt content in request body for Codex CLI", 400);
    return json(res, err.status, err.body);
  }

  const cwd = process.cwd();
  const outputPath = path.join(os.tmpdir(), "codex-proxy-" + crypto.randomBytes(8).toString("hex") + ".txt");
  const codexJs = path.join(
    process.env.APPDATA || "C:\\Users\\isaac\\AppData\\Roaming",
    "npm", "node_modules", "@openai", "codex", "bin", "codex.js"
  );

  logLine("codex_cli_spawn", { model: target.model, cwd, promptLength: prompt.length });

  try {
    const result = await new Promise((resolve, reject) => {
      const args = [
        codexJs,
        "exec",
        "-m", target.model,
        "--skip-git-repo-check",
        "-C", cwd,
        "--output-last-message", outputPath,
        "--dangerously-bypass-approvals-and-sandbox",
        prompt
      ];
      const child = spawn(process.execPath, args, {
        cwd,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false
      });

      let stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("close", (code) => {
        let lastMessage = "";
        try {
          if (fs.existsSync(outputPath)) {
            lastMessage = fs.readFileSync(outputPath, "utf8").trim();
            fs.unlinkSync(outputPath);
          }
        } catch {}
        resolve({ code, lastMessage, stderr: stderr.trim() });
      });
      child.on("error", (error) => { reject(error); });
    });

    if (result.code !== 0 && !result.lastMessage) {
      logLine("codex_cli_error", { code: result.code, stderr: result.stderr });
      return json(res, 502, {
        type: "error",
        error: {
          type: "api_error",
          message: "Codex CLI exited with code " + result.code + (result.stderr ? ": " + result.stderr.slice(0, 500) : "")
        }
      });
    }

    const textContent = result.lastMessage || "";
    const anthropicMessage = {
      id: requestId("msg"),
      type: "message",
      role: "assistant",
      model: body.model || target.requestedModel,
      content: [{ type: "text", text: textContent }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: {
        input_tokens: estimateTokensFromJson(body),
        output_tokens: estimateTokensFromJson(textContent)
      }
    };

    if (body.stream === false) {
      return json(res, 200, anthropicMessage);
    }
    anthropicMessageToSse(res, anthropicMessage);
  } catch (error) {
    logLine("codex_cli_spawn_error", { message: error.message });
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch {}
    return json(res, 502, {
      type: "error",
      error: { type: "api_error", message: "Codex CLI spawn error: " + error.message }
    });
  }
}

async function main() {
  assertNotGlobalProxyPollution();
  const config = loadConfig();
  const startedAt = new Date().toISOString();
  writeState(config, startedAt);

  // Build ceiling map at startup from config
  // MODEL_CEILINGS is module-level so clampMaxTokens can reference it
  Object.assign(MODEL_CEILINGS, buildCeilingMap(config.models));
  logLine("proxy_ceilings_loaded", { count: Object.keys(MODEL_CEILINGS).length });

  // Build catalog-name → provider/model map for mp-* catalog name resolution
  loadCatalogNameMap();
  logLine("proxy_catalog_loaded", { count: Object.keys(CATALOG_NAME_MAP).length });

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "HEAD" && req.url === "/") {
        res.writeHead(200);
        res.end();
        return;
      }

      if (req.method === "GET" && req.url === "/health") {
        const proxyStats = loadProxyStats();
        const uptimeSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000));
        return json(res, 200, {
          ok: true,
          uptime_s: uptimeSeconds,
          last_restart_at: startedAt,
          restarts_today: Number(proxyStats.restartsToday || 0),
          version: PROXY_VERSION,
          pid: process.pid
        });
      }

      if (req.method === "GET" && req.url === "/catalog") {
        if (!fs.existsSync(CATALOG_PATH)) {
          return json(res, 200, { generatedAt: null, models: [] });
        }
        return json(res, 200, JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8")));
      }

      if (req.method === "POST" && req.url.startsWith("/v1/messages/count_tokens")) {
        const body = await readJsonBody(req);
        return handleCountTokens(res, body);
      }

      if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) {
        return json(res, 404, {
          type: "error",
          error: {
            type: "not_found_error",
            message: `Unsupported route: ${req.method} ${req.url}`
          }
        });
      }

      const body = await readJsonBody(req);
      const { sessionId, effectiveRequestedModel, sessionOverride } = getEffectiveRequestedModel(req, body.model);
      const target = resolveTarget(config, effectiveRequestedModel);
      const provider = config.providers[target.provider];

      if (!provider?.enabled) {
        const err = createAnthropicError("invalid_request_error", `Provider '${target.provider}' is not enabled`, 400);
        return json(res, err.status, err.body);
      }

      logLine("routing_request", {
        sessionId,
        requestedModel: body.model,
        effectiveRequestedModel,
        sessionOverride: sessionOverride?.activeMainModel || null,
        provider: target.provider,
        upstreamModel: target.model
      });

      if (provider.type === "anthropic") {
        return await proxyAnthropic(req, res, target, provider, body, config);
      }
      if (provider.type === "openai-chat") {
        return await proxyOpenAi(req, res, target, provider, body, config);
      }

      if (provider.type === "codex-cli") {
        return await proxyCodexCli(req, res, target, body);
      }
      const err = createAnthropicError("invalid_request_error", `Unsupported provider type '${provider.type}'`, 400);
      return json(res, err.status, err.body);
    } catch (error) {
      logLine("proxy_error", { message: error.message, stack: error.stack });
      return json(res, 500, {
        type: "error",
        error: {
          type: "api_error",
          message: error.message
        }
      });
    }
  });

  server.listen(config.proxy.port, config.proxy.host, () => {
    logLine("proxy_started", { host: config.proxy.host, port: config.proxy.port, pid: process.pid });
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logLine("proxy_signal", { signal, pid: process.pid });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

// Module-level ceiling map â€” populated in main() after config load
const MODEL_CEILINGS = {};

main().catch((error) => {
  logLine("startup_failure", { message: error.message, stack: error.stack });
  process.exit(1);
});
