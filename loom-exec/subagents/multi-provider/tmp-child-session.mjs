import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import process from "node:process";
import path from "node:path";
import { loadConfig, readClaudeGlobalEnv, resolveConfiguredModel } from "./shared.mjs";

export const CLAUDE_EXE = "C:\\Users\\isaac\\.local\\bin\\claude.exe";
export const OAUTH_SETTINGS = "C:\\Users\\isaac\\.claude\\multi-provider\\oauth-test-settings.json";
export const SESSION_SETTINGS = "C:\\Users\\isaac\\.claude\\multi-provider\\session-settings.json";
export const USER_SETTINGS = "C:\\Users\\isaac\\.claude\\settings.json";
export const LOCAL_SETTINGS = "C:\\Users\\isaac\\.claude\\settings.local.json";
export const ENSURE_PROXY = "C:\\Users\\isaac\\.claude\\multi-provider\\ensure-proxy.mjs";
export const CODEX_RUNNER = "C:\\Users\\isaac\\.claude\\multi-provider\\codex-runner.mjs";

export function readClaudeEnv() {
  return readClaudeGlobalEnv();
}

export function isAnthropicModel(model) {
  return model === "sonnet" ||
    model === "opus" ||
    model === "haiku" ||
    model.startsWith("claude-") ||
    model.startsWith("anthropic/");
}

export function normalizeAnthropicModel(model) {
  if (model.startsWith("anthropic/")) {
    return model.slice("anthropic/".length);
  }
  return model;
}

export function isCodexModel(model) {
  return model.startsWith("openai/");
}

export function normalizeCodexModel(model) {
  return model.startsWith("openai/") ? model.slice("openai/".length) : model;
}

export function buildChildInvocation(model, prompt) {
  const descriptor = resolveConfiguredModel(loadConfig(), model);

  if (descriptor?.provider === "openai" || isCodexModel(model)) {
    return {
      route: "codex",
      anthropic: false,
      file: process.execPath,
      args: [
        CODEX_RUNNER,
        descriptor?.model || normalizeCodexModel(model),
        process.cwd(),
        prompt
      ]
    };
  }

  const anthropic = descriptor ? descriptor.provider === "anthropic" : isAnthropicModel(model);
  const normalizedModel = descriptor
    ? (anthropic ? descriptor.model : `${descriptor.provider}/${descriptor.model}`)
    : (anthropic ? normalizeAnthropicModel(model) : model);
  const args = [
    "-p",
    "--bare",
    "--dangerously-skip-permissions",
    "--model",
    normalizedModel
  ];

  if (anthropic) {
    args.push("--settings", OAUTH_SETTINGS);
  } else {
    args.push("--settings", SESSION_SETTINGS);
  }

  args.push(prompt);

  return {
    route: "gateway",
    anthropic,
    file: CLAUDE_EXE,
    args
  };
}

export function spawnChildSession(model, prompt, cwd, extraOptions = {}) {
  const invocation = buildChildInvocation(model, prompt);
  const env = {
    ...process.env,
    ...readClaudeEnv()
  };

  if (invocation.route === "gateway") {
    delete env.ANTHROPIC_BASE_URL;
    delete env.ANTHROPIC_API_KEY;

    const ensured = spawnSync(process.execPath, [ENSURE_PROXY], {
      cwd: "C:\\Users\\isaac\\.claude\\multi-provider",
      env,
      windowsHide: true,
      stdio: "inherit" // Help see if it fails
    });

    if (ensured.status !== 0) {
      throw new Error(`Multi-provider proxy failed to start (exit ${ensured.status}).`);
    }

    if (!invocation.anthropic) {
      env.ANTHROPIC_API_KEY = "local-proxy";
    }
    env.ANTHROPIC_BASE_URL = `http://127.0.0.1:18765`;
  }

  if (invocation.route === "codex") {
    delete env.ANTHROPIC_BASE_URL;
    delete env.ANTHROPIC_API_KEY;
    invocation.args[2] = cwd;
  }

  return spawn(invocation.file, invocation.args, {
    cwd,
    env,
    windowsHide: true,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    ...extraOptions
  });
}

export function runChild(model, prompt, cwd) {
  return new Promise((resolve) => {
    const child = spawnChildSession(model, prompt, cwd);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("close", (code) => {
      resolve({
        code,
        stdout: stdout.trim(),
        stderr: stderr.trim()
      });
    });

    child.on("error", (error) => {
      resolve({
        code: 1,
        stdout: stdout.trim(),
        stderr: error.message
      });
    });
  });
}
