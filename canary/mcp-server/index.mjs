/**
 * loom-canary MCP server — Phase 2 real implementation
 * Tool prefix: loom__canary__*
 *
 * Architecture: "session directory" model.
 *   Each session is a directory under SESSIONS_ROOT/<id>/
 *   with meta.json + turns/N-prompt.txt + turns/N-response.json.
 *
 *   send_prompt invokes a fresh `claude --print` as LoomCanary via
 *   PowerShell Start-Process -Credential on each turn.
 *
 *   This avoids cross-session stdin pipe ACL fights on Windows.
 *   Tradeoff: no persistent REPL state, but each call captures
 *   structured output and detects auth issues gracefully.
 *
 * Auth: LoomCanary OAuth is currently expired (#44 pending /login).
 *   send_prompt detects "Not logged in" and returns { status: "auth_pending" }.
 *
 * BW: password fetched via `bw get password <itemId>` at spawn time.
 *   If BW session is locked, spawn returns { error: "bw_locked" }.
 *
 * Tools:
 *   loom__canary__spawn_session   — initialize a session dir, return session_id
 *   loom__canary__send_prompt     — run claude --print as LoomCanary, capture output
 *   loom__canary__list_sessions   — enumerate sessions dir
 *   loom__canary__kill_session    — kill any LoomCanary claude.exe processes + delete dir
 *   loom__canary__read_log        — read turn logs for a session
 */

import { Server }               from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
}                               from "@modelcontextprotocol/sdk/types.js";
import { randomUUID }           from "crypto";
import {
  existsSync, mkdirSync, writeFileSync,
  readFileSync, readdirSync, rmSync,
}                               from "fs";
import { execSync, spawnSync }  from "child_process";
import path                     from "path";

// ── Constants ────────────────────────────────────────────────────────────────

const CANARY_BASE    = "C:/Users/isaac/.loom/canary";
const SESSIONS_ROOT  = `${CANARY_BASE}/sessions`;
const SCRATCH_DIR    = `${CANARY_BASE}/scratch`;
const LOG_FILE       = "C:/Users/isaac/.loom/loom-core/logs/loom-canary.log";
const CANARY_USER    = "LoomCanary";
const BW_ITEM_ID     = "1a1e94d7-9d6c-4342-99cf-b43c0069c9d3";
const CLAUDE_CMD     = "C:\\Users\\LoomCanary\\.npm-canary\\claude.cmd";
const SHARED_CLAUDE  = "C:\\Users\\isaac\\.loom\\canary\\claude-install\\claude.cmd";
const SEND_TIMEOUT   = 60_000;  // ms — max time for a single claude --print turn

// ── Logging ──────────────────────────────────────────────────────────────────

import { appendFileSync } from "fs";

function writeLog(msg) {
  const ts = new Date().toISOString();
  const line = `[${ts}] loom-canary-mcp: ${msg}\n`;
  try {
    mkdirSync("C:/Users/isaac/.loom/loom-core/logs", { recursive: true });
    appendFileSync(LOG_FILE, line, "utf8");
  } catch { /* non-fatal */ }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function ensureDirs() {
  for (const d of [SESSIONS_ROOT, SCRATCH_DIR]) {
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
  }
}

function sessionDir(sessionId) {
  return path.join(SESSIONS_ROOT, sessionId);
}

function readMeta(sessionId) {
  const metaPath = path.join(sessionDir(sessionId), "meta.json");
  if (!existsSync(metaPath)) return null;
  return JSON.parse(readFileSync(metaPath, "utf8"));
}

function writeMeta(sessionId, meta) {
  writeFileSync(
    path.join(sessionDir(sessionId), "meta.json"),
    JSON.stringify(meta, null, 2),
    "utf8"
  );
}

/**
 * Fetch LoomCanary password from Bitwarden CLI.
 * Returns { password: string } or { error: string }.
 */
function getBWPassword() {
  try {
    // Pass BW_SESSION from the parent environment so bw doesn't prompt interactively.
    // MCP server child processes may not inherit all env vars — explicitly forward BW_SESSION.
    const bwEnv = { ...process.env };
    if (!bwEnv.BW_SESSION && process.env.BW_SESSION) {
      bwEnv.BW_SESSION = process.env.BW_SESSION;
    }

    const result = spawnSync(
      "bw",
      ["get", "password", BW_ITEM_ID, "--nointeraction"],
      { encoding: "utf8", timeout: 10_000, env: bwEnv }
    );

    if (result.status !== 0 || result.status === null) {
      const stderr = (result.stderr || "").toString().trim();
      const stdout = (result.stdout || "").toString().trim();
      const combined = stderr + stdout;
      if (
        combined.includes("locked") ||
        combined.includes("You are not logged in") ||
        combined.includes("not logged") ||
        combined.includes("Vault is locked") ||
        result.status === null
      ) {
        return { error: "bw_locked", detail: "BW vault locked — run `bw unlock` in the host session and ensure BW_SESSION env is exported" };
      }
      return { error: "bw_error", detail: stderr || stdout || `exit ${result.status}` };
    }
    const pw = (result.stdout || "").toString().trim();
    if (!pw) return { error: "bw_empty", detail: "bw returned empty password" };
    return { password: pw };
  } catch (e) {
    return { error: "bw_exception", detail: e.message };
  }
}

/**
 * Resolve the claude.cmd path to use for LoomCanary.
 * Prefers the per-user install; falls back to shared.
 */
function resolveClaudeCmd() {
  if (existsSync(CLAUDE_CMD.replace(/\//g, "\\"))) return CLAUDE_CMD;
  if (existsSync(SHARED_CLAUDE.replace(/\//g, "\\"))) return SHARED_CLAUDE;
  return CLAUDE_CMD; // best guess
}

/**
 * Run `claude --print <prompt>` as LoomCanary via PowerShell Start-Process -Credential.
 * Returns { output: string, exitCode: number } or { error: string }.
 */
function runClaudeAsLoomCanary(prompt, password, workingDir, timeoutMs = SEND_TIMEOUT) {
  const claudeCmd = resolveClaudeCmd();

  // Write prompt to a temp file so we avoid shell escaping nightmares
  const promptFile = path.join(workingDir, "_prompt.txt");
  const outputFile = path.join(workingDir, "_output.txt");
  const errFile    = path.join(workingDir, "_stderr.txt");

  try {
    writeFileSync(promptFile, prompt, "utf8");
    if (existsSync(outputFile)) rmSync(outputFile);
    if (existsSync(errFile)) rmSync(errFile);
  } catch (e) {
    return { error: "write_prompt_failed", detail: e.message };
  }

  // PowerShell script that:
  //   1. Creates PSCredential for LoomCanary
  //   2. Runs claude.cmd --print via Start-Process -Credential -Wait
  //   3. Captures stdout/stderr via temp files (can't capture across sessions directly)
  //   4. But since Start-Process -Credential runs in a NEW session, we redirect
  //      output inside the cmd /c invocation using >> file
  //
  // Note: cross-session stdout redirect requires the child to write to a shared path.
  // We use -RedirectStandardOutput which DOES work for non-interactive processes
  // when -NoNewWindow is set (same console station limitation applies on Win11 Home,
  // but for non-interactive cmd.exe this works).

  const promptFileWin = promptFile.replace(/\//g, "\\");
  const outputFileWin = outputFile.replace(/\//g, "\\");
  const errFileWin    = errFile.replace(/\//g, "\\");
  const claudeCmdWin  = claudeCmd.replace(/\//g, "\\");

  const psScript = `
$pw = ConvertTo-SecureString ${JSON.stringify(password)} -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential("${CANARY_USER}", $pw)
$promptContent = Get-Content ${JSON.stringify(promptFileWin)} -Raw -Encoding UTF8
$proc = Start-Process -FilePath "cmd.exe" \`
  -ArgumentList "/c", "set USERPROFILE=C:\\\\Users\\\\${CANARY_USER} && set APPDATA=C:\\\\Users\\\\${CANARY_USER}\\\\AppData\\\\Roaming && ${claudeCmdWin.replace(/\\/g, "\\\\")} --print", $promptContent \`
  -Credential $cred \`
  -RedirectStandardOutput ${JSON.stringify(outputFileWin)} \`
  -RedirectStandardError ${JSON.stringify(errFileWin)} \`
  -NoNewWindow \`
  -Wait \`
  -PassThru
exit $proc.ExitCode
`.trim();

  const psScriptFile = path.join(workingDir, "_run.ps1");
  try {
    writeFileSync(psScriptFile, psScript, "utf8");
  } catch (e) {
    return { error: "write_script_failed", detail: e.message };
  }

  try {
    const result = spawnSync(
      "powershell.exe",
      ["-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", psScriptFile.replace(/\//g, "\\")],
      { encoding: "utf8", timeout: timeoutMs + 5000 }
    );

    const exitCode = result.status ?? -1;
    let stdout = "";
    let stderr = "";

    try { stdout = existsSync(outputFile) ? readFileSync(outputFile, "utf8") : ""; } catch {}
    try { stderr = existsSync(errFile)    ? readFileSync(errFile, "utf8")    : ""; } catch {}

    // Detect auth failure
    const combined = stdout + stderr;
    if (
      combined.includes("Not logged in") ||
      combined.includes("Please run /login") ||
      combined.includes("not authenticated")
    ) {
      return {
        status: "auth_pending",
        message: "LoomCanary OAuth token expired. Isaac must run `claude /login` as LoomCanary first.",
        isaac_action: "claude /login as LoomCanary (#44)",
        raw_output: combined.slice(0, 1000),
      };
    }

    return { output: stdout, stderr, exitCode };
  } catch (e) {
    return { error: "spawn_failed", detail: e.message };
  }
}

/**
 * Check if any claude.exe / claude.cmd processes are running as LoomCanary.
 * Returns array of PIDs.
 */
function getLoomCanaryClaudePids() {
  try {
    const result = spawnSync(
      "powershell.exe",
      [
        "-NonInteractive",
        "-Command",
        `Get-Process -Name "claude","node" -ErrorAction SilentlyContinue | ` +
        `Where-Object { try { (Get-Process -Id $_.Id -IncludeUserName).UserName -like "*${CANARY_USER}*" } catch { $false } } | ` +
        `Select-Object -ExpandProperty Id`
      ],
      { encoding: "utf8", timeout: 10_000 }
    );
    const pids = (result.stdout || "")
      .split(/\r?\n/)
      .map(l => parseInt(l.trim()))
      .filter(n => !isNaN(n));
    return pids;
  } catch {
    return [];
  }
}

// ── MCP Server ───────────────────────────────────────────────────────────────

const server = new Server(
  { name: "loom-canary", version: "0.2.0" },
  { capabilities: { tools: {} } }
);

// ── Tool definitions ─────────────────────────────────────────────────────────
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "loom__canary__spawn_session",
      description:
        "Initialize a new canary session directory for LoomCanary. " +
        "Fetches LoomCanary password from Bitwarden. " +
        "Returns session_id. Note: LoomCanary OAuth may be expired (#44) — " +
        "send_prompt will report auth_pending gracefully.",
      inputSchema: {
        type: "object",
        properties: {
          label: {
            type: "string",
            description: "Optional human label for this session (e.g. 'test-mcp-hooks').",
          },
          cwd: {
            type: "string",
            description: "Working directory for claude inside the session. Defaults to C:/Users/LoomCanary.",
          },
        },
        required: [],
      },
    },
    {
      name: "loom__canary__send_prompt",
      description:
        "Send a prompt to a canary session. Runs `claude --print <prompt>` as LoomCanary " +
        "using Start-Process -Credential. Returns output or auth_pending if OAuth expired. " +
        "Each call is one-shot (no persistent REPL). Turn is logged to session dir.",
      inputSchema: {
        type: "object",
        properties: {
          session_id: {
            type: "string",
            description: "Session ID from spawn_session.",
          },
          prompt: {
            type: "string",
            description: "Prompt text to send to claude.",
          },
          timeout_ms: {
            type: "number",
            description: "Max ms to wait for claude reply. Default 60000.",
            default: 60000,
          },
        },
        required: ["session_id", "prompt"],
      },
    },
    {
      name: "loom__canary__list_sessions",
      description:
        "List all canary sessions (active and completed) from the sessions directory.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
      },
    },
    {
      name: "loom__canary__kill_session",
      description:
        "Terminate any running LoomCanary claude processes and optionally delete session dir.",
      inputSchema: {
        type: "object",
        properties: {
          session_id: {
            type: "string",
            description: "Session ID to kill. Pass 'all' to kill all LoomCanary claude processes.",
          },
          delete_dir: {
            type: "boolean",
            description: "Delete the session directory after killing. Default false.",
            default: false,
          },
        },
        required: ["session_id"],
      },
    },
    {
      name: "loom__canary__read_log",
      description:
        "Read turn logs for a canary session. Returns all turns or last N.",
      inputSchema: {
        type: "object",
        properties: {
          session_id: {
            type: "string",
            description: "Session ID to read logs for.",
          },
          last_n: {
            type: "number",
            description: "Return only last N turns. 0 = all. Default 0.",
            default: 0,
          },
        },
        required: ["session_id"],
      },
    },
  ],
}));

// ── Tool handlers ─────────────────────────────────────────────────────────────
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  ensureDirs();

  try {
    switch (name) {

      // ── spawn_session ──────────────────────────────────────────────────────
      case "loom__canary__spawn_session": {
        const sessionId = randomUUID();
        const sDir = sessionDir(sessionId);
        mkdirSync(path.join(sDir, "turns"), { recursive: true });

        // Fetch BW password up front to verify we can auth
        const bwResult = getBWPassword();
        const bwOk = !bwResult.error;

        const meta = {
          session_id:  sessionId,
          label:       args.label ?? null,
          cwd:         args.cwd ?? `C:\\Users\\${CANARY_USER}`,
          created_at:  new Date().toISOString(),
          status:      "ready",
          turn_count:  0,
          bw_ok:       bwOk,
          bw_error:    bwResult.error ?? null,
          claude_cmd:  resolveClaudeCmd(),
        };
        writeMeta(sessionId, meta);

        const warnings = [];
        if (!bwOk) {
          warnings.push(`BW password fetch failed: ${bwResult.error} — ${bwResult.detail}. send_prompt will also fail until BW is unlocked.`);
        }

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              session_id:  sessionId,
              session_dir: sDir,
              status:      "ready",
              bw_ok:       bwOk,
              claude_cmd:  meta.claude_cmd,
              warnings,
              note: "LoomCanary OAuth may be expired (#44). send_prompt will return auth_pending gracefully.",
            }, null, 2),
          }],
          isError: false,
        };
      }

      // ── send_prompt ────────────────────────────────────────────────────────
      case "loom__canary__send_prompt": {
        const { session_id, prompt, timeout_ms = SEND_TIMEOUT } = args;

        const meta = readMeta(session_id);
        if (!meta) {
          return {
            content: [{ type: "text", text: JSON.stringify({ error: "session_not_found", session_id }) }],
            isError: true,
          };
        }

        // Get BW password
        const bwResult = getBWPassword();
        if (bwResult.error) {
          return {
            content: [{ type: "text", text: JSON.stringify({
              error:        "bw_locked",
              detail:       bwResult.detail,
              session_id,
              isaac_action: "Run `bw unlock` in the JARVIS host session",
            }) }],
            isError: true,
          };
        }

        const turnNum = meta.turn_count + 1;
        const turnDir = path.join(sessionDir(session_id), "turns", String(turnNum));
        mkdirSync(turnDir, { recursive: true });

        const result = runClaudeAsLoomCanary(prompt, bwResult.password, turnDir, timeout_ms);

        // Update meta
        meta.turn_count = turnNum;
        meta.last_turn_at = new Date().toISOString();
        if (result.status === "auth_pending") {
          meta.status = "auth_pending";
        }
        writeMeta(session_id, meta);

        // Write turn record
        writeFileSync(
          path.join(turnDir, "turn.json"),
          JSON.stringify({ turn: turnNum, prompt, result, ts: new Date().toISOString() }, null, 2),
          "utf8"
        );

        if (result.status === "auth_pending") {
          return {
            content: [{ type: "text", text: JSON.stringify({ ...result, session_id, turn: turnNum }) }],
            isError: false,
          };
        }

        if (result.error) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ...result, session_id, turn: turnNum }) }],
            isError: true,
          };
        }

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              session_id,
              turn:      turnNum,
              exit_code: result.exitCode,
              output:    result.output,
              stderr:    result.stderr,
            }, null, 2),
          }],
          isError: false,
        };
      }

      // ── list_sessions ──────────────────────────────────────────────────────
      case "loom__canary__list_sessions": {
        ensureDirs();
        const entries = [];

        let dirs = [];
        try { dirs = readdirSync(SESSIONS_ROOT); } catch { /* empty */ }

        for (const d of dirs) {
          const meta = readMeta(d);
          if (meta) {
            entries.push({
              session_id:  d,
              label:       meta.label,
              status:      meta.status,
              turn_count:  meta.turn_count,
              created_at:  meta.created_at,
              last_turn_at: meta.last_turn_at ?? null,
            });
          }
        }

        entries.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ sessions: entries, count: entries.length }, null, 2),
          }],
          isError: false,
        };
      }

      // ── kill_session ───────────────────────────────────────────────────────
      case "loom__canary__kill_session": {
        const { session_id, delete_dir = false } = args;
        const results = [];

        // Kill LoomCanary claude processes
        const pids = getLoomCanaryClaudePids();
        if (pids.length > 0) {
          try {
            spawnSync("taskkill", ["/F", "/PID", ...pids.map(String)], { encoding: "utf8", timeout: 10_000 });
            results.push(`Killed PIDs: ${pids.join(", ")}`);
          } catch (e) {
            results.push(`taskkill failed: ${e.message}`);
          }
        } else {
          results.push("No LoomCanary claude processes found.");
        }

        if (session_id !== "all") {
          const meta = readMeta(session_id);
          if (meta) {
            meta.status = "killed";
            meta.killed_at = new Date().toISOString();
            writeMeta(session_id, meta);
            results.push(`Session ${session_id} marked killed.`);

            if (delete_dir) {
              try {
                rmSync(sessionDir(session_id), { recursive: true, force: true });
                results.push(`Session directory deleted.`);
              } catch (e) {
                results.push(`Delete failed: ${e.message}`);
              }
            }
          } else {
            results.push(`Session ${session_id} not found (may already be deleted).`);
          }
        }

        return {
          content: [{ type: "text", text: JSON.stringify({ session_id, results }, null, 2) }],
          isError: false,
        };
      }

      // ── read_log ───────────────────────────────────────────────────────────
      case "loom__canary__read_log": {
        const { session_id, last_n = 0 } = args;

        const meta = readMeta(session_id);
        if (!meta) {
          return {
            content: [{ type: "text", text: JSON.stringify({ error: "session_not_found", session_id }) }],
            isError: true,
          };
        }

        const turnsDir = path.join(sessionDir(session_id), "turns");
        const turns = [];

        let turnDirs = [];
        try { turnDirs = readdirSync(turnsDir); } catch { /* empty */ }

        for (const td of turnDirs) {
          const turnFile = path.join(turnsDir, td, "turn.json");
          if (existsSync(turnFile)) {
            try {
              turns.push(JSON.parse(readFileSync(turnFile, "utf8")));
            } catch { /* skip corrupt */ }
          }
        }

        turns.sort((a, b) => a.turn - b.turn);

        const sliced = last_n > 0 ? turns.slice(-last_n) : turns;

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              session_id,
              meta: {
                label:        meta.label,
                status:       meta.status,
                turn_count:   meta.turn_count,
                created_at:   meta.created_at,
                last_turn_at: meta.last_turn_at ?? null,
              },
              turns: sliced,
            }, null, 2),
          }],
          isError: false,
        };
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (err) {
    return {
      content: [{ type: "text", text: `loom-canary internal error: ${err.message}\n${err.stack}` }],
      isError: true,
    };
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
// Server running — stdout is MCP wire, do not console.log here
