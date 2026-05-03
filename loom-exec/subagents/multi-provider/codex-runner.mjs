import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import process from "node:process";

const [, , model, cwd, prompt] = process.argv;

if (!model || !cwd || prompt === undefined) {
  process.stderr.write("Usage: node codex-runner.mjs <model> <cwd> <prompt>\n");
  process.exit(1);
}

const outputPath = path.join(os.tmpdir(), `codex-last-message-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`);
const codexJs = path.join(process.env.APPDATA || "C:\\Users\\isaac\\AppData\\Roaming", "npm", "node_modules", "@openai", "codex", "bin", "codex.js");

const args = [
  codexJs,
  "exec",
  "-m",
  model,
  "--skip-git-repo-check",
  "-C",
  cwd,
  "--output-last-message",
  outputPath,
  "--dangerously-bypass-approvals-and-sandbox",
  prompt
];

const child = spawn(process.execPath, args, {
  cwd,
  windowsHide: true,
  stdio: ["ignore", "ignore", "pipe"],
  shell: false
});

let stderr = "";
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

child.on("close", (code) => {
  let lastMessage = "";
  if (fs.existsSync(outputPath)) {
    lastMessage = fs.readFileSync(outputPath, "utf8").trim();
    fs.unlinkSync(outputPath);
  }

  if (lastMessage) {
    process.stdout.write(lastMessage);
  }

  if (code !== 0) {
    if (stderr.trim()) {
      process.stderr.write(stderr.trim());
    }
    process.exit(code || 1);
    return;
  }

  const relevantWarnings = stderr
    .split(/\r?\n/)
    .filter((line) => line && /ERROR:|invalid_request_error|Logged in using ChatGPT/i.test(line))
    .join("\n")
    .trim();

  if (!lastMessage && relevantWarnings) {
    process.stderr.write(relevantWarnings);
  }

  process.exit(0);
});

child.on("error", (error) => {
  process.stderr.write(error.message);
  process.exit(1);
});
