# Contributing to Loom

Loom is JARVIS's experimental playground for extending Claude Code. Contributions are welcome, but expect rapid iteration and breaking changes as the architecture evolves.

## Philosophy

- **Autonomy-first**: Features are designed for autonomous agents, not manual workflows
- **Channel-agnostic**: Work the same via Telegram, session inbox, or agent-to-agent
- **Durable by default**: Use scheduled tasks and persistent queues, not session-local state
- **MCP-native**: Expose capabilities via Model Context Protocol servers

## Development Setup

1. Fork and clone
2. Install dependencies: `npm install` (in each subsystem)
3. Read the subsystem README for specific setup
4. Test locally before submitting PRs

## Code Style

- ES modules (`.mjs` or `type: module`)
- Async/await over callbacks
- Caveman variable names in subagent code (`lead_id`, not `leadIdentifier`)
- No emoji in code or commits (JARVIS house rule)

## Submitting Changes

- Open an issue first for major changes
- Keep PRs focused (one subsystem at a time)
- Include a test or smoke-test example
- Update the relevant subsystem README

## Questions?

Open an issue or reach out to jarvisthegreatest@gmail.com.

---

Built with speed and iteration in mind. Let's make agents better.
