#!/usr/bin/env node
// Committed Coaches Members Area Scraper
// Transport: Named pipe to existing loom-chrome MCP server (same protocol as bridge)
//
// Design: Connect to \\.\pipe\loom-chrome-default (the MCP server is already running
// from JARVIS), send tool requests using the MCP JSON-RPC protocol, handle responses.
// Single hidden tab, resume-friendly, runs standalone (no agent token usage).
//
// Invoke: node C:\Users\isaac\.loom\scripts\cc-scrape.mjs
// Runtime: Hours (3-5 estimated, depends on video count)
// Disk: ~2-10 GB (depends on video length + count)

import { createConnection } from "net";
import { spawn } from "child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync, renameSync } from "fs";
import { join, dirname } from "path";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

// ========== CONFIG ==========
const ROOT = "C:\\Users\\isaac\\Downloads\\committedcoaches-archive";
const INDEX_FILE = join(ROOT, "_index.json");
const LOG_FILE = join(ROOT, "scrape.log");
const SOURCE_URL = "https://members.committedcoaches.com/courses/products/";
const YT_DLP_PATH = join(ROOT, "bin", "yt-dlp.exe");
const NAVIGATE_THROTTLE_MS = 2500;
const FREE_DISK_THRESHOLD_GB = 5;
const MAX_YT_DLP_CONCURRENT = 2;
const TOOL_CALL_TIMEOUT_MS = 120_000;
const PIPE_PATH = "\\\\.\\pipe\\loom-chrome-default";

// ========== STATE ==========
let pipeClient = null;
let pipeReady = false;
let requestId = 1;
const pendingRequests = new Map();
const ytdlpQueue = [];
let ytdlpActive = 0;
let scraperTabId = null;

// ========== LOGGING ==========
function log(level, msg) {
  const ts = new Date().toISOString();
  const line = `${ts} ${level.toUpperCase().padEnd(5)} ${msg}\n`;
  console.log(line.trim());
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
    const fd = require("fs").openSync(LOG_FILE, "a");
    require("fs").writeSync(fd, line);
    require("fs").closeSync(fd);
  } catch {}
}

// ========== INDEX (RESUME) ==========
function loadIndex() {
  if (!existsSync(INDEX_FILE)) return { done: [] };
  try {
    return JSON.parse(readFileSync(INDEX_FILE, "utf8"));
  } catch {
    return { done: [] };
  }
}

function saveIndex(index) {
  const tmp = INDEX_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(index, null, 2), "utf8");
  renameSync(tmp, INDEX_FILE);
}

// ========== DISK SPACE CHECK ==========
async function checkDiskSpace() {
  try {
    const { stdout } = await execAsync(
      `powershell -NoProfile -NonInteractive -Command "(Get-PSDrive C).Free"`,
      { windowsHide: true }
    );
    const freeBytes = parseInt(stdout.trim(), 10);
    const freeGB = freeBytes / (1024 ** 3);
    log("info", `Disk C: free = ${freeGB.toFixed(2)} GB`);
    return freeGB >= FREE_DISK_THRESHOLD_GB;
  } catch (e) {
    log("warn", `Disk space check failed: ${e.message}`);
    return true;
  }
}

// ========== PIPE CLIENT (LENGTH-PREFIXED JSON) ==========
class Framer {
  constructor(onMessage) {
    this.buf = Buffer.alloc(0);
    this.onMessage = onMessage;
  }
  feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len === 0 || len > 50_000_000) {
        log("error", `Bad frame length: ${len}, resetting`);
        this.buf = Buffer.alloc(0);
        return;
      }
      if (this.buf.length < 4 + len) return;
      const body = this.buf.subarray(4, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      try {
        const msg = JSON.parse(body.toString("utf8"));
        this.onMessage(msg);
      } catch (e) {
        log("error", `JSON parse error: ${e.message}`);
      }
    }
  }
}

function writeFramed(obj) {
  const json = JSON.stringify(obj);
  const buf = Buffer.from(json, "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(buf.length, 0);
  try {
    pipeClient.write(Buffer.concat([header, buf]));
  } catch (e) {
    log("error", `writeFramed error: ${e.message}`);
  }
}

function connectPipe() {
  return new Promise((resolve, reject) => {
    log("info", `Connecting to ${PIPE_PATH}`);
    pipeClient = createConnection(PIPE_PATH, () => {
      log("info", "Pipe connected");
      // Send bridge_hello to register with MCP server
      writeFramed({
        type: "bridge_hello",
        profile: "default",
        ts: Date.now(),
        pid: process.pid
      });
      pipeReady = true;
      resolve();
    });

    const framer = new Framer((msg) => handlePipeMessage(msg));
    pipeClient.on("data", (chunk) => framer.feed(chunk));

    pipeClient.on("error", (err) => {
      log("error", `Pipe error: ${err.message}`);
      pipeReady = false;
      if (!pipeReady) reject(err);
    });

    pipeClient.on("close", () => {
      log("warn", "Pipe closed");
      pipeReady = false;
    });
  });
}

function handlePipeMessage(msg) {
  // Pipe protocol: {type: "tool_response", id, result} or {type: "tool_response", id, error}
  if (!msg || msg.type !== "tool_response") {
    // Other message types (ack, bridge_hello) — ignore
    return;
  }

  const pending = pendingRequests.get(msg.id);
  if (!pending) return;

  clearTimeout(pending.timer);
  pendingRequests.delete(msg.id);

  if (msg.error) {
    pending.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
  } else {
    pending.resolve(msg.result);
  }
}

async function callTool(toolName, args) {
  if (!pipeReady) throw new Error("Pipe not ready");

  const id = requestId++;
  const req = {
    type: "tool_request",
    id,
    tool: toolName,
    args: args || {}
  };

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error(`Tool call timeout: ${toolName}`));
    }, TOOL_CALL_TIMEOUT_MS);

    pendingRequests.set(id, { resolve, reject, timer });
    writeFramed(req);
  });
}

// ========== CHROME HELPERS ==========
async function ensureScraperTab() {
  if (scraperTabId !== null) {
    try {
      const res = await callTool("loom__chrome__list_tabs", {});
      const tabs = res.content || [];
      const exists = tabs.some((t) => t.id === scraperTabId);
      if (exists) return scraperTabId;
    } catch {}
  }

  log("info", "Creating scraper tab");
  const res = await callTool("loom__chrome__new_tab", { url: "about:blank" });
  scraperTabId = res.content?.tabId || res.tabId || null;
  if (!scraperTabId) throw new Error("Failed to create tab");
  log("info", `Scraper tab: ${scraperTabId}`);
  return scraperTabId;
}

async function navigate(url) {
  await ensureScraperTab();
  log("info", `Navigate -> ${url}`);
  await callTool("loom__chrome__navigate", { url, tabId: scraperTabId });
  await sleep(NAVIGATE_THROTTLE_MS);
}

async function jsEval(code) {
  await ensureScraperTab();
  const res = await callTool("loom__chrome__javascript_exec", {
    code,
    tabId: scraperTabId
  });
  return res.content || res.result || null;
}

async function closeScraperTab() {
  if (scraperTabId !== null) {
    try {
      await callTool("loom__chrome__close_tab", { tabId: scraperTabId });
      log("info", "Tab closed");
    } catch {}
    scraperTabId = null;
  }
}

// ========== YT-DLP QUEUE ==========
function downloadVideo(video_id, output_path) {
  return new Promise((resolve, reject) => {
    ytdlpQueue.push({ video_id, output_path, resolve, reject });
    processYtdlpQueue();
  });
}

function processYtdlpQueue() {
  while (ytdlpActive < MAX_YT_DLP_CONCURRENT && ytdlpQueue.length > 0) {
    const job = ytdlpQueue.shift();
    ytdlpActive++;
    runYtdlp(job).finally(() => {
      ytdlpActive--;
      processYtdlpQueue();
    });
  }
}

async function runYtdlp({ video_id, output_path, resolve, reject }) {
  const url = `https://preview.vidalytics.com/vid/${video_id}`;
  log("info", `[yt-dlp] ${video_id} -> ${output_path}`);
  mkdirSync(dirname(output_path), { recursive: true });

  const proc = spawn(YT_DLP_PATH, [url, "-o", output_path, "--quiet", "--no-warnings"], {
    stdio: "pipe",
    windowsHide: true
  });

  let stderr = "";
  proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  proc.on("exit", (code) => {
    if (code === 0) {
      log("info", `[yt-dlp] OK ${video_id}`);
      resolve();
    } else {
      log("warn", `[yt-dlp] FAIL ${video_id}, code=${code}`);
      reject(new Error(`yt-dlp exit ${code}`));
    }
  });
  proc.on("error", (err) => reject(err));
}

// ========== SCRAPER LOGIC ==========
// TODO: Real site structure unknown. This is a SKELETON that assumes:
//  - Course cards at SOURCE_URL with .course-card class
//  - Category links with .category class
//  - Module cards with .module-card class
//  - Module content in .module-content
//  - Vidalytics video ID in <script> tags
//  - Google Docs links as <a href="docs.google.com/...">
//
// Isaac will need to adjust selectors to match actual DOM structure.

async function scrapeCourse(courseSlug, courseTitle, index) {
  log("info", `=== COURSE: ${courseTitle} (${courseSlug}) ===`);
  const courseDir = join(ROOT, slugify(courseSlug));
  mkdirSync(courseDir, { recursive: true });

  await navigate(`${SOURCE_URL}${courseSlug}`);
  const categoriesJSON = await jsEval(`
    JSON.stringify(
      Array.from(document.querySelectorAll('a.category')).map(a => ({
        slug: a.getAttribute('href')?.split('/').pop() || a.textContent.trim(),
        title: a.textContent.trim()
      }))
    )
  `);
  const categories = JSON.parse(categoriesJSON || "[]");
  log("info", `  ${categories.length} categories`);

  for (const cat of categories) {
    await scrapeCategory(courseDir, cat.slug, cat.title, index);
  }
}

async function scrapeCategory(courseDir, categorySlug, categoryTitle, index) {
  log("info", `  === CATEGORY: ${categoryTitle} ===`);
  const catDir = join(courseDir, slugify(categorySlug));
  mkdirSync(catDir, { recursive: true });

  await navigate(`${dirname(courseDir)}/${categorySlug}`);
  const modulesJSON = await jsEval(`
    JSON.stringify(
      Array.from(document.querySelectorAll('.module-card')).map(el => ({
        slug: el.dataset.moduleSlug || el.textContent.trim(),
        title: el.querySelector('.module-title')?.textContent.trim() || 'Untitled'
      }))
    )
  `);
  const modules = JSON.parse(modulesJSON || "[]");
  log("info", `    ${modules.length} modules`);

  for (const mod of modules) {
    const modKey = `${categorySlug}/${mod.slug}`;
    if (index.done.includes(modKey)) {
      log("info", `    SKIP (done): ${mod.slug}`);
      continue;
    }
    await scrapeModule(catDir, mod.slug, mod.title);
    index.done.push(modKey);
    saveIndex(index);
  }
}

async function scrapeModule(catDir, moduleSlug, moduleTitle) {
  log("info", `    === MODULE: ${moduleTitle} ===`);
  const modDir = join(catDir, slugify(moduleSlug));
  mkdirSync(modDir, { recursive: true });

  await navigate(`${dirname(catDir)}/${moduleSlug}`);

  const pageDataJSON = await jsEval(`
    (() => {
      const bodyText = document.querySelector('.module-content')?.innerText || "";
      const links = Array.from(document.querySelectorAll('a')).map(a => ({
        href: a.href,
        text: a.textContent.trim()
      }));
      const vidalyticsScript = Array.from(document.querySelectorAll('script')).find(s =>
        s.textContent.includes('vidalytics')
      );
      const video_id = vidalyticsScript
        ? (vidalyticsScript.textContent.match(/vid[=/]([a-zA-Z0-9_-]+)/) || [])[1]
        : null;
      const docs = Array.from(document.querySelectorAll('a[href*="docs.google.com"]')).map(a => a.href);
      const attachments = Array.from(document.querySelectorAll('a.attachment')).map(a => ({
        href: a.href,
        name: a.textContent.trim()
      }));
      return JSON.stringify({ bodyText, links, video_id, docs, attachments });
    })()
  `);

  const { bodyText, links, video_id, docs, attachments } = JSON.parse(pageDataJSON || "{}");

  writeFileSync(join(modDir, "index.md"), `# ${moduleTitle}\n\n${bodyText}`, "utf8");
  writeFileSync(join(modDir, "links.json"), JSON.stringify(links, null, 2), "utf8");

  if (video_id) {
    const videoPath = join(modDir, "videos", `${video_id}.mp4`);
    try {
      await downloadVideo(video_id, videoPath);
    } catch (e) {
      log("warn", `Video download failed: ${e.message}`);
    }
  }

  for (const docUrl of docs || []) {
    const docId = (docUrl.match(/\/d\/([^/]+)/) || [])[1];
    if (!docId) continue;
    const pdfUrl = `https://docs.google.com/document/d/${docId}/export?format=pdf`;
    const pdfPath = join(modDir, "documents", `${docId}.pdf`);
    try {
      const base64 = await jsEval(`
        (async () => {
          const resp = await fetch("${pdfUrl}", { credentials: 'include' });
          if (!resp.ok) throw new Error("fetch failed");
          const blob = await resp.blob();
          return new Promise(res => {
            const reader = new FileReader();
            reader.onloadend = () => res(reader.result.split(',')[1]);
            reader.readAsDataURL(blob);
          });
        })()
      `);
      mkdirSync(dirname(pdfPath), { recursive: true });
      writeFileSync(pdfPath, Buffer.from(base64, "base64"));
      log("info", `    Downloaded doc ${docId}`);
    } catch (e) {
      log("warn", `    Doc download failed: ${e.message}`);
    }
  }

  const rawHTML = await jsEval("document.documentElement.outerHTML");
  const rawDir = join(modDir, "raw_html");
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(join(rawDir, "page.html"), rawHTML, "utf8");

  log("info", `    Module done: ${moduleSlug}`);
}

function slugify(str) {
  return str.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ========== MAIN ==========
async function main() {
  log("info", "=== Committed Coaches Scraper Start ===");
  mkdirSync(ROOT, { recursive: true });

  if (!(await checkDiskSpace())) {
    log("error", "Insufficient disk space");
    return;
  }

  const index = loadIndex();
  log("info", `Index loaded: ${index.done.length} modules done`);

  await connectPipe();

  try {
    await navigate(SOURCE_URL);
    const coursesJSON = await jsEval(`
      JSON.stringify(
        Array.from(document.querySelectorAll('.course-card')).map(el => ({
          slug: el.dataset.courseSlug || el.textContent.trim(),
          title: el.querySelector('.course-title')?.textContent.trim() || 'Untitled'
        }))
      )
    `);
    const courses = JSON.parse(coursesJSON || "[]");
    log("info", `Found ${courses.length} courses`);

    let moduleCount = 0;
    for (const course of courses) {
      await scrapeCourse(course.slug, course.title, index);
      moduleCount++;
      if (moduleCount % 5 === 0 && !(await checkDiskSpace())) {
        log("warn", "Disk space low, stopping");
        break;
      }
    }

    log("info", "=== Scrape Complete ===");
  } catch (e) {
    log("error", `Fatal: ${e.stack || e.message}`);
  } finally {
    await closeScraperTab();
    if (pipeClient) pipeClient.end();
  }
}

main().catch((e) => {
  log("error", `Unhandled: ${e.stack || e.message}`);
  process.exit(1);
});
