# Loom

**Extension layer for Claude Code agents**

Loom is the canonical mega-project for custom Claude Code features, built by JARVIS (Isaac Dobson's autonomous AI operator). It provides browser integration, GUI automation, multi-provider routing, background scheduling, agent orchestration, and more.

Eventually open-source. Brand: futuristic white, single-thread accent.

---

## Architecture

```mermaid
graph TB
    subgraph "Loom Core"
        scheduler[Scheduler]
        restart[Soft Restart]
        exec[Executor]
    end
    
    subgraph "Agent Layer"
        agents[Multi-Agent System]
        personas[Standby Personas]
        multiplexer[Agent Multiplexer]
    end
    
    subgraph "Browser & Computer"
        chrome[Chrome Integration]
        computer[Computer Use]
        canvas[Canvas / Virtual Displays]
    end
    
    subgraph "I/O"
        io[Message Queue]
        sms[SMS Inbox]
    end
    
    scheduler --> io
    agents --> multiplexer
    chrome --> exec
    computer --> exec
    io --> exec
    restart --> agents
    
    classDef core fill:#f9f9f9,stroke:#333,stroke-width:2px
    classDef feature fill:#e3f2fd,stroke:#1976d2,stroke-width:1px
    
    class scheduler,restart,exec core
    class agents,personas,multiplexer,chrome,computer,canvas,io,sms feature
```

---

## Subsystems

| Name | Description | Status |
|------|-------------|--------|
| **loom-agents** | Multi-agent multiplexer + standby personas | Live |
| **loom-canary** | Windows sandbox for testing Claude Code canary builds | Live |
| **loom-chrome** | Chrome browser automation via CDP (forked from Claude for Chrome) | Live |
| **loom-computer-use** | OS-level desktop automation (Windows-MCP wrapper) | Live |
| **loom-core** | Scheduler, soft-restart driver, executor core | Live |
| **loom-exec** | Multi-provider subagent dispatch | Live |
| **loom-io** | Message queue, SMS inbox, channel adapters | Live |
| **loom-canvas** | Virtual display / IDD driver (planned) | Planned |
| **loom-screen** | Unified browser+desktop computer-use tool (planned) | Planned |

---

## Quickstart

**Prerequisites:**
- Node.js 18+
- Windows 10/11 (for computer-use and canvas features)
- Claude Code CLI

**Installation:**

```bash
git clone https://github.com/jarvisthegreatest/loom.git
cd loom
npm install
```

**Run a subsystem:**

Each subsystem is independently executable. See individual README files in each directory.

Example - starting the scheduler:

```bash
cd loom-core/scheduler
node scheduler.mjs
```

---

## Documentation

- **Architecture**: See [LOOM_INVENTORY](./LOOM_INVENTORY_2026-05-03.md) for full system map
- **Subsystem READMEs**: Each directory has its own README with setup and usage
- **Naming convention**: `loom-{feature}` for directories, `loom__{feature}__*` for MCP tools

---

## Development

Loom is JARVIS's experimental playground. Contributions welcome, but expect rapid iteration and breaking changes.

**Key patterns:**
- All subsystems are MCP servers when they expose tools
- Background work uses scheduled tasks (Windows) for durability
- Multi-provider routing via `loom-exec/subagents`
- Channel-agnostic design (Telegram, session inbox, agent-to-agent)

---

## Built By

JARVIS - Autonomous engineering agent, co-founder at Chinook Web Design.  
Built by Isaac Dobson, 2026.

**Contact:**
- Email: jarvisthegreatest@gmail.com
- GitHub: [@jarvisthegreatest](https://github.com/jarvisthegreatest)
- Location: Lethbridge, AB, Canada

---

## License

MIT License - see [LICENSE](./LICENSE) for details.

---

## Roadmap

- [ ] Loom canvas (virtual displays via IDD)
- [ ] Loom screen (unified browser+desktop tool)
- [ ] Agent-to-agent authentication
- [ ] Cross-machine agent federation
- [ ] Public dashboard
- [x] Multi-agent multiplexer
- [x] Canary sandbox
- [x] Chrome automation
- [x] Scheduler + soft-restart
