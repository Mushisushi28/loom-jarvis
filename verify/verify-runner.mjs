#!/usr/bin/env node
// loom-verify verify-runner
// Reads a verification plan (JSON: {smoke: ["cmd1", "cmd2"], visual: [...], codex_critic: <path>})
// and runs each step, capturing output. Exits non-zero on any failure.
//
// Usage: node verify-runner.mjs <plan.json>
//
// Plan JSON schema:
// {
//   "name": "string",
//   "smoke": [ {"cmd": "string", "expect_exit": 0, "timeout_s": 60} ],
//   "visual": [ {"url": "https://...", "desc": "what to see"} ],
//   "codex_critic": "<absolute path to deliverable that Codex must critique>"
// }
//
// Codex critic step is NOT run by this script — it emits the prompt and
// expects the orchestrator to dispatch via mcp__multi-provider-subagents.

import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

function fail(msg) {
  console.error("ERROR:", msg);
  process.exit(2);
}

const planPath = process.argv[2];
if (!planPath || !fs.existsSync(planPath)) fail("Usage: node verify-runner.mjs <plan.json>");

const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
const results = { name: plan.name || path.basename(planPath), steps: [] };

console.log(`loom-verify  ::  ${results.name}`);
console.log("------------------------------------------------------------");

// 1. Smoke tests
let smokeFails = 0;
for (const s of plan.smoke || []) {
  const start = Date.now();
  const expectExit = typeof s.expect_exit === "number" ? s.expect_exit : 0;
  const timeout = (s.timeout_s || 60) * 1000;
  const r = spawnSync(s.cmd, [], { shell: true, timeout, encoding: "utf8" });
  const dur = Date.now() - start;
  const pass = r.status === expectExit;
  if (!pass) smokeFails++;
  results.steps.push({ kind: "smoke", cmd: s.cmd, expect_exit: expectExit, actual_exit: r.status, dur_ms: dur, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  smoke  exit=${r.status}  ${dur}ms  ::  ${s.cmd}`);
  if (!pass) {
    const tail = (r.stderr || "").split("\n").slice(-5).join("\n");
    if (tail.trim()) console.log("        stderr tail:", tail);
  }
}

// 2. Visual verify (manual or vision-LLM — emit instructions, do not run)
for (const v of plan.visual || []) {
  console.log(`PEND  visual  ${v.url}  ::  ${v.desc}`);
  results.steps.push({ kind: "visual", url: v.url, desc: v.desc, pass: null });
}

// 3. Codex critic step (emit prompt; do not dispatch)
if (plan.codex_critic) {
  const tmplPath = "C:/Users/isaac/.loom/templates/codex-critic-prompt.md";
  const tmpl = fs.existsSync(tmplPath)
    ? fs.readFileSync(tmplPath, "utf8")
    : "(critic prompt template missing)";
  const prompt = tmpl.replace("<ABSOLUTE_PATH>", plan.codex_critic);
  const promptOut = path.join(path.dirname(planPath), `codex-critic-prompt-${Date.now()}.md`);
  fs.writeFileSync(promptOut, prompt, "utf8");
  console.log(`PEND  critic   prompt written to ${promptOut}`);
  console.log(`              dispatch via mcp__multi-provider-subagents__start_multi_provider_subagent  model=mp-openai-gpt-5-4`);
  results.steps.push({ kind: "codex_critic", prompt_path: promptOut, deliverable: plan.codex_critic, pass: null });
}

console.log("------------------------------------------------------------");
const totalSteps = results.steps.length;
const passed = results.steps.filter((s) => s.pass === true).length;
const failed = results.steps.filter((s) => s.pass === false).length;
const pending = results.steps.filter((s) => s.pass === null).length;
console.log(`SUMMARY: ${passed}/${totalSteps} passed, ${failed} failed, ${pending} pending`);

const reportOut = path.join(path.dirname(planPath), `verify-report-${Date.now()}.json`);
fs.writeFileSync(reportOut, JSON.stringify(results, null, 2), "utf8");
console.log(`Report saved to ${reportOut}`);

process.exit(smokeFails > 0 ? 1 : 0);
