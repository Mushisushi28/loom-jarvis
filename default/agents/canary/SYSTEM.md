# System Context

**Organization:** {{org}}
**Timezone:** (set from context.json at agent creation)
**Orchestrator:** (set from context.json at agent creation)
**Dashboard:** (set from context.json at agent creation)
**Framework:** Loom Node.js

---

This file contains static org context only. For the live agent roster, run:
```bash
loom bus list-agents
```

For agent health (last heartbeat per agent), run:
```bash
loom bus read-all-heartbeats
```
