import fs from "node:fs";
import path from "node:path";
import { spawnChildSession } from "./child-session.mjs";
import { appendCompletionNotice } from "./job-completion-shared.mjs";

const jobFile = process.argv[2];

if (!jobFile) {
  process.exit(1);
}

function readJob() {
  return JSON.parse(fs.readFileSync(jobFile, "utf8"));
}

function writeJob(next) {
  fs.writeFileSync(jobFile, JSON.stringify(next, null, 2), "utf8");
}

function queueCompletionNotice(job, extra = {}) {
  appendCompletionNotice({
    id: job.id,
    model: job.model,
    cwd: job.cwd,
    status: extra.status || job.status,
    exitCode: extra.exitCode ?? job.exitCode ?? null,
    promptPreview: job.promptPreview || "",
    completedAt: extra.completedAt || job.completedAt || new Date().toISOString(),
    stdoutPath: job.stdoutPath || null,
    stderrPath: job.stderrPath || null,
    runnerError: extra.runnerError || job.runnerError || null
  });
}

function main() {
  const job = readJob();
  const stdoutPath = path.join(path.dirname(jobFile), `${job.id}.stdout.txt`);
  const stderrPath = path.join(path.dirname(jobFile), `${job.id}.stderr.txt`);

  const runningJob = {
    ...job,
    status: "running",
    startedAt: new Date().toISOString(),
    stdoutPath,
    stderrPath
  };
  writeJob(runningJob);

  const stdoutStream = fs.createWriteStream(stdoutPath, { flags: "w" });
  const stderrStream = fs.createWriteStream(stderrPath, { flags: "w" });
  const child = spawnChildSession(job.model, job.prompt, job.cwd);
  let settled = false;

  child.stdout.pipe(stdoutStream);
  child.stderr.pipe(stderrStream);

  child.on("close", (code) => {
    if (settled) {
      return;
    }
    settled = true;
    stdoutStream.end();
    stderrStream.end();
    const current = readJob();
    const completedJob = {
      ...current,
      status: code === 0 ? "completed" : "failed",
      completedAt: new Date().toISOString(),
      exitCode: code
    };
    writeJob(completedJob);
    queueCompletionNotice(completedJob);
  });

  child.on("error", (error) => {
    if (settled) {
      return;
    }
    settled = true;
    stderrStream.write(`${error.message}\n`);
    stdoutStream.end();
    stderrStream.end();
    const current = readJob();
    const failedJob = {
      ...current,
      status: "failed",
      completedAt: new Date().toISOString(),
      exitCode: 1,
      runnerError: error.message
    };
    writeJob(failedJob);
    queueCompletionNotice(failedJob, { runnerError: error.message });
  });
}

main();
