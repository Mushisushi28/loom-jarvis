/**
 * loom-agents / multiplexer-tui
 *
 * Terminal UI that renders N agent output streams in split panes and routes
 * keystrokes to the focused pane's control socket.
 *
 * Phase 3 deliverable — stub only.
 * See spec: C:\Users\isaac\.claude\projects\C--Users-isaac\memory\spec_loom_agents_2026-04-29.md
 *
 * OPEN QUESTION: library choice
 *   Option A: blessed (mature, unmaintained, Windows flaky)
 *   Option B: ink (React-based, good Windows support, streaming via useStdout)
 *   Option C: raw VT100 + node streams (no dep, most control, most work)
 *   Option D: xterm.js in Electron/Tauri window (Phase 5 web UI path)
 *
 * Recommendation: start with ink for Phase 3 TUI, upgrade to xterm.js for Phase 5.
 */

// TODO Phase 3: npm install ink react
// import React, { useState, useEffect } from 'react';
// import { render, Box, Text, useInput, useStdin } from 'ink';

import { list } from '../registry/registry.mjs';

/**
 * PaneModel — in-memory representation of one agent pane.
 * @typedef {{ agentId: string, persona: string, lines: string[], focused: boolean }}
 */

/**
 * Launch the TUI.
 *
 * TODO Phase 3:
 *   1. Load registry → build initial pane list
 *   2. Subscribe to each agent's control socket for stdout events
 *   3. Render split panes with ink <Box> layout
 *   4. Tab/arrow to switch focus; Ctrl+N to spawn new agent; Ctrl+Q to quit
 *   5. Forward typed input to focused pane's control socket as { type: "input", data }
 *
 * TODO Phase 4:
 *   - "broadcast mode": Ctrl+B sends same input to all agents
 *   - status bar: shows agent count, focused agent, job queue depth
 */
export async function launch() {
  console.log('[multiplexer] stub — TUI not yet implemented (Phase 3)');

  // Stub: print current agent list from registry
  const agents = list();
  if (agents.length === 0) {
    console.log('[multiplexer] no agents registered yet. Spawn one with: loom agents spawn <persona>');
  } else {
    console.log(`[multiplexer] ${agents.length} agent(s) in registry:`);
    for (const a of agents) {
      console.log(`  [${a.status}] ${a.agentId.slice(0, 8)} — ${a.persona} @ ${a.cwd}`);
    }
  }
}

export default { launch };
