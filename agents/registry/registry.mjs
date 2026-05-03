/**
 * loom-agents / registry
 *
 * Atomic JSON registry at C:\Users\isaac\.loom\agents\state\registry.json
 * Keyed by agentId.
 *
 * Entry shape:
 * {
 *   agentId:       string,   // UUID
 *   persona:       string,   // persona name
 *   cwd:           string,
 *   status:        "starting"|"idle"|"working"|"exited"|"error",
 *   ptyPid:        number|null,
 *   controlPort:   number,   // TCP port in 19000-19999 range
 *   jobId:         string|null,
 *   spawnedAt:     string,   // ISO
 *   lastActiveAt:  string,   // ISO
 * }
 *
 * Atomic write: write to .tmp then fs.rename (POSIX atomic).
 * On Windows, rename over existing file requires an unlink first.
 */

import {
  readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync
} from 'fs';
import path from 'path';

const STATE_DIR  = 'C:/Users/isaac/.loom/agents/state';
const REG_PATH   = path.join(STATE_DIR, 'registry.json');
const TMP_PATH   = REG_PATH + '.tmp';

function ensureStateDir() {
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
}

/** Load registry object (keyed by agentId). Returns {} if missing. */
function load() {
  ensureStateDir();
  if (!existsSync(REG_PATH)) return {};
  try {
    return JSON.parse(readFileSync(REG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

/** Atomic persist. */
function save(data) {
  ensureStateDir();
  writeFileSync(TMP_PATH, JSON.stringify(data, null, 2), 'utf8');
  // Windows: rename over existing file requires removing destination first
  if (existsSync(REG_PATH)) {
    try { unlinkSync(REG_PATH); } catch { /* ignore */ }
  }
  renameSync(TMP_PATH, REG_PATH);
}

/**
 * Register a newly spawned agent.
 * @param {{ agentId, persona, cwd, ptyPid, controlPort, status }} entry
 */
export function register(entry) {
  const now = new Date().toISOString();
  const reg = load();
  reg[entry.agentId] = {
    jobId: null,
    ...entry,
    spawnedAt: now,
    lastActiveAt: now,
  };
  save(reg);
}

/**
 * Remove an agent entry.
 * @param {string} agentId
 */
export function unregister(agentId) {
  const reg = load();
  delete reg[agentId];
  save(reg);
}

/**
 * Partial-update an entry and bump lastActiveAt.
 * @param {string} agentId
 * @param {object} patch
 */
export function update(agentId, patch) {
  const reg = load();
  if (!reg[agentId]) throw new Error(`Unknown agentId: ${agentId}`);
  reg[agentId] = { ...reg[agentId], ...patch, lastActiveAt: new Date().toISOString() };
  save(reg);
}

/**
 * Return all entries as an array, optionally filtered by status.
 * @param {string|null} statusFilter
 * @returns {object[]}
 */
export function list(statusFilter = null) {
  const entries = Object.values(load());
  return statusFilter ? entries.filter(e => e.status === statusFilter) : entries;
}

/**
 * Return one entry by agentId, or null.
 * @param {string} agentId
 * @returns {object|null}
 */
export function get(agentId) {
  return load()[agentId] ?? null;
}

export default { register, unregister, update, list, get };
