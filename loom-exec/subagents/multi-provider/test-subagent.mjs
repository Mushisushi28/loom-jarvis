import { spawnChildSession } from "./child-session.mjs";
import process from "node:process";

const model = "sonnet";
const prompt = "echo 'hello from subagent'";
const cwd = process.cwd();

console.log(`Spawning subagent: ${model} with prompt: ${prompt}`);

const child = spawnChildSession(model, prompt, cwd);

child.stdout.on("data", (chunk) => {
  process.stdout.write(`STDOUT: ${chunk}`);
});

child.stderr.on("data", (chunk) => {
  process.stderr.write(`STDERR: ${chunk}`);
});

child.on("close", (code) => {
  console.log(`Subagent exited with code: ${code}`);
  process.exit(code);
});
