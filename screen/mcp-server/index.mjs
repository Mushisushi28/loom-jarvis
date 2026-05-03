#!/usr/bin/env node
// loom-screen MCP server (Phase 1 SCAFFOLD)
// Status: stub. Lists planned tools. Returns "not implemented" for every call.
//
// See spec:
//   C:\Users\isaac\.claude\projects\C--Users-isaac\memory\spec_loom_screen_2026-04-28.md
//
// Phase 1 (deferred port): proxy loom__screen__browser__* to loom-chrome MCP,
// and loom__screen__os__* to upstream windows-mcp. This file is the surface
// definition only — wiring is intentionally not implemented.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const SUBSYSTEM = "loom-screen";
const VERSION = "0.1.0";

// ---- Planned tool inventory (rebrand mapping from spec section 4) ----
const PLANNED_TOOLS = [
  // ----- BROWSER SURFACE (proxies loom-chrome) -----
  { name: "loom__screen__browser__tabs_context",  surface: "browser", maps: "loom-chrome.tabs_context_mcp" },
  { name: "loom__screen__browser__tabs_create",   surface: "browser", maps: "loom-chrome.tabs_create_mcp"  },
  { name: "loom__screen__browser__navigate",      surface: "browser", maps: "loom-chrome.navigate"         },
  { name: "loom__screen__browser__computer",      surface: "browser", maps: "loom-chrome.computer"         },
  { name: "loom__screen__browser__find",          surface: "browser", maps: "loom-chrome.find"             },
  { name: "loom__screen__browser__read_page",     surface: "browser", maps: "loom-chrome.read_page"        },
  { name: "loom__screen__browser__get_page_text", surface: "browser", maps: "loom-chrome.get_page_text"    },
  { name: "loom__screen__browser__form_input",    surface: "browser", maps: "loom-chrome.form_input"       },
  { name: "loom__screen__browser__javascript",    surface: "browser", maps: "loom-chrome.javascript_tool"  },
  { name: "loom__screen__browser__read_console",  surface: "browser", maps: "loom-chrome.read_console_messages" },
  { name: "loom__screen__browser__read_network",  surface: "browser", maps: "loom-chrome.read_network_requests" },
  { name: "loom__screen__browser__resize",        surface: "browser", maps: "loom-chrome.resize_window"    },
  { name: "loom__screen__browser__upload",        surface: "browser", maps: "loom-chrome.upload_image"     },
  { name: "loom__screen__browser__shortcuts_list",    surface: "browser", maps: "loom-chrome.shortcuts_list"    },
  { name: "loom__screen__browser__shortcuts_execute", surface: "browser", maps: "loom-chrome.shortcuts_execute" },
  { name: "loom__screen__browser__gif",           surface: "browser", maps: "loom-chrome.gif_creator"      },

  // ----- OS SURFACE (proxies upstream windows-mcp) -----
  { name: "loom__screen__os__app",            surface: "os", maps: "windows-mcp.App"          },
  { name: "loom__screen__os__click",          surface: "os", maps: "windows-mcp.Click"        },
  { name: "loom__screen__os__clipboard",      surface: "os", maps: "windows-mcp.Clipboard"    },
  { name: "loom__screen__os__filesystem",     surface: "os", maps: "windows-mcp.FileSystem"   },
  { name: "loom__screen__os__move",           surface: "os", maps: "windows-mcp.Move"         },
  { name: "loom__screen__os__multi_edit",     surface: "os", maps: "windows-mcp.MultiEdit"    },
  { name: "loom__screen__os__multi_select",   surface: "os", maps: "windows-mcp.MultiSelect"  },
  { name: "loom__screen__os__notification",   surface: "os", maps: "windows-mcp.Notification" },
  { name: "loom__screen__os__powershell",     surface: "os", maps: "windows-mcp.PowerShell"   },
  { name: "loom__screen__os__process",        surface: "os", maps: "windows-mcp.Process"      },
  { name: "loom__screen__os__registry",       surface: "os", maps: "windows-mcp.Registry"     },
  { name: "loom__screen__os__scrape",         surface: "os", maps: "windows-mcp.Scrape"       },
  { name: "loom__screen__os__screenshot",     surface: "os", maps: "windows-mcp.Screenshot"   },
  { name: "loom__screen__os__scroll",         surface: "os", maps: "windows-mcp.Scroll"       },
  { name: "loom__screen__os__shortcut",       surface: "os", maps: "windows-mcp.Shortcut"     },
  { name: "loom__screen__os__snapshot",       surface: "os", maps: "windows-mcp.Snapshot"     },
  { name: "loom__screen__os__type",           surface: "os", maps: "windows-mcp.Type"         },
  { name: "loom__screen__os__wait",           surface: "os", maps: "windows-mcp.Wait"         },
];

// ---- MCP wiring ----
const server = new Server(
  { name: SUBSYSTEM, version: VERSION },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: PLANNED_TOOLS.map((t) => ({
      name: t.name,
      description: `[SCAFFOLD: not implemented] surface=${t.surface}, maps to ${t.maps}. See spec_loom_screen_2026-04-28.md.`,
      inputSchema: {
        type: "object",
        properties: {
          _phase1_stub: {
            type: "string",
            description: "loom-screen is in scaffold phase. No tool calls are wired yet."
          }
        },
        additionalProperties: true
      }
    }))
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params?.name ?? "(unknown)";
  return {
    content: [
      {
        type: "text",
        text:
          `loom-screen scaffold: tool '${name}' is not implemented yet.\n` +
          `Phase 1 will proxy this call to the upstream MCP per spec section 5.\n` +
          `Spec: C:\\\\Users\\\\isaac\\\\.claude\\\\projects\\\\C--Users-isaac\\\\memory\\\\spec_loom_screen_2026-04-28.md`
      }
    ],
    isError: false
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
