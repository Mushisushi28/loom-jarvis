# Claude Code Multi-Provider Gateway

This folder adds a hybrid multi-provider layer on top of your existing Claude Code install.

What it does:

- Keeps `claude.exe` free to use native Anthropic OAuth for `opus`, `sonnet`, and `haiku`
- Gives `claw.cmd` a local Anthropic-style gateway on `http://127.0.0.1:18765`
- Routes requests to different upstream providers based on the `model` string
- Lets custom Claude Code subagents pin `model:` to values like `zai/glm-5-turbo` or `openai/gpt-5.4`
- Exposes an MCP bridge so normal OAuth Claude sessions can call provider-specific child workers
- Uses Codex CLI with ChatGPT OAuth for `openai/...` child workers instead of requiring `OPENAI_API_KEY`
- Adds per-session main-agent switching for proxy-backed `claw` sessions via `/zmodel`, `/amodel`, and `/mainmodel`

Model format:

- `anthropic/claude-sonnet-4-6`
- `zai/glm-5-turbo`
- `openai/gpt-5.4`

Key files:

- `config.json`: providers, model catalog, aliases
- `server.mjs`: local proxy
- `ensure-proxy.mjs`: starts the proxy if needed
- `session-settings.json`: provider-aware settings used only by `claw.cmd`
- `oauth-test-settings.json`: lightweight settings used for Anthropic OAuth child workers
- `generate-subagents.mjs`: writes one provider-pinned subagent per configured model
- `scan-zai-models.mjs`: refreshes the live Z.ai roster and writes `zai-model-scan.json`
- `subagent-mcp.mjs`: MCP bridge for model-specific child workers from normal Claude sessions
- `codex-runner.mjs`: wrapper that runs `codex exec` with your local Codex OAuth session
- `job-runner.mjs`: detached background runner for external child workers
- `main-modelctl.mjs`: session-aware main-agent model switch helper for proxy-backed sessions
- `main-session-state.json`: active per-session main-agent override state
- `catalog.json`: generated list of subagents/models
- `zai-model-scan.json`: last live Z.ai account scan and smoke-test results
- `JARVIS_README.md`: operator guide for JARVIS on which tools and model strings to use

Notes:

- Anthropic-compatible providers are streamed through directly.
- Z.ai models go through the local Anthropic-compatible gateway.
- OpenAI models run through Codex CLI using the ChatGPT login stored in `~/.codex/auth.json`.
- Normal `claude.exe` sessions keep Anthropic OAuth intact because they do not use the gateway by default.
- Use the `multi-provider-subagents` MCP tools from a normal Claude session when you want the agent to delegate work to a specific external model.
- The current Z.ai roster is not hard-coded from docs; it was refreshed from the live account and tested through inference.
- For the main agent in a `claw` session:
  - `/zmodel glm-5.1` switches the running session to that Z.ai model on the next turn
  - `/amodel opus` switches the running session back to Anthropic on the next turn
  - `/mainmodel` shows the current effective session route
- Background delegation is available through:
  - `start_multi_provider_subagent`
  - `get_multi_provider_subagent_status`
  - `get_multi_provider_subagent_result`
- Codex OAuth supports the Codex model family available to your local ChatGPT-backed Codex install, not arbitrary legacy API models.
