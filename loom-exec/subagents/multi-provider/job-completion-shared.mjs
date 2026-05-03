import fs from "node:fs";
import path from "node:path";

export const ROOT_DIR = "C:\\Users\\isaac\\.claude\\multi-provider";
export const JOBS_DIR = path.join(ROOT_DIR, "jobs");
export const COMPLETION_INBOX = path.join(ROOT_DIR, "job-completion-inbox.json");
export const COMPLETION_CONSUMED_DIR = path.join(ROOT_DIR, "completion-consumed");

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function readCompletionInbox() {
  return readJsonFile(COMPLETION_INBOX, []);
}

export function appendCompletionNotice(event) {
  const current = readCompletionInbox();
  const next = Array.isArray(current) ? current : [];
  next.push(event);
  writeJsonFile(COMPLETION_INBOX, next);
}

export function consumeCompletionInbox() {
  const entries = readCompletionInbox();
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }

  fs.mkdirSync(COMPLETION_CONSUMED_DIR, { recursive: true });
  const archivePath = path.join(
    COMPLETION_CONSUMED_DIR,
    `job-completion-inbox-${Date.now()}.json`
  );
  writeJsonFile(archivePath, entries);
  try {
    fs.rmSync(COMPLETION_INBOX, { force: true });
  } catch {
  }
  return entries;
}
