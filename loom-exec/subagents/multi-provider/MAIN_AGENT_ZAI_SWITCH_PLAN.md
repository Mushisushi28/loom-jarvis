# Main-Agent Z.ai Switching Plan

Date: April 1, 2026

## Goal

Make it possible to switch the main Jarvis agent to any verified Z.ai model from inside a running Claude Code session.

Target user experience:

- Jarvis is already running.
- You type a command in-session.
- Jarvis switches from an Anthropic model like `opus` to a Z.ai model like `glm-5.1`.
- Jarvis keeps using Claude Code as the harness, so tools, MCP servers, hooks, slash commands, and skills still work.
- The new model applies to the next turn and stays active until changed again.

Examples:

- `/zmodel glm-5.1`
- `/zmodel glm-5-turbo`
- `/amodel opus`
- `/amodel sonnet`

## Current State

The current setup already has the right foundation for this:

- [`C:\Users\isaac\.local\bin\claw.cmd`](C:\Users\isaac\.local\bin\claw.cmd)
  starts Claude Code behind the local gateway.
- [`C:\Users\isaac\.claude\multi-provider\server.mjs`](C:\Users\isaac\.claude\multi-provider\server.mjs)
  routes by `model` string.
- [`C:\Users\isaac\.claude\multi-provider\config.json`](C:\Users\isaac\.claude\multi-provider\config.json)
  already contains the verified Z.ai model catalog and alias map.
- [`C:\Users\isaac\.claude\multi-provider\session-settings.json`](C:\Users\isaac\.claude\multi-provider\session-settings.json)
  already pins the main Claude alias slots to Z.ai values when using `claw`.

Right now, however, there is still an important limitation:

- The provider route is effectively chosen at session startup.
- Claude Code's built-in `/model` picker can switch model aliases, but it is not a general external provider catalog.
- So while `claw` can run through the proxy, the in-session main-agent provider switcher is not implemented yet.

## Official Claude Code Constraints

As of April 1, 2026, the official Claude Code configuration surface supports:

- model aliases like `opus`, `sonnet`, `haiku`
- `ANTHROPIC_DEFAULT_OPUS_MODEL`
- `ANTHROPIC_DEFAULT_SONNET_MODEL`
- `ANTHROPIC_DEFAULT_HAIKU_MODEL`
- `CLAUDE_CODE_SUBAGENT_MODEL`
- `modelOverrides`
- one `ANTHROPIC_CUSTOM_MODEL_OPTION`

What it does not provide is an open provider registry for the native `/model` picker.

That means:

- We can make the main agent use any Z.ai model.
- We can make switching happen from inside the session.
- We cannot cleanly make the stock `/model` list show every Z.ai model as first-class native entries without patching Claude internals.

Official docs used for this conclusion:

- [Claude Code settings](https://code.claude.com/docs/en/settings)
- [Claude Code model configuration](https://code.claude.com/docs/en/model-config)

Important doc behaviors:

- `/model` works with the alias families and pinned mappings.
- `modelOverrides` remaps Anthropic model IDs to provider-specific strings.
- `ANTHROPIC_CUSTOM_MODEL_OPTION` adds only one custom picker entry.

## Recommended Strategy

Use Claude Code as the harness and add a custom in-session command layer for provider switching.

This is the clean path because:

- Claude Code remains the runtime.
- All existing tools and MCP servers remain available.
- Z.ai only replaces the upstream model backend.
- Anthropic remains available for switching back.
- The blast radius is much smaller than patching Claude's internal model picker.

The key design decision is:

- Do not try to force Claude Code's native `/model` picker to become a full provider catalog.
- Instead, keep `/model` useful for a few pinned slots.
- Add a custom command for the complete Z.ai roster.

## Desired Final Behavior

### Behavior A: Running through proxy

Jarvis must be launched through the gateway-backed path, not a direct Anthropic-only path.

That means the active main session must start from:

- [`C:\Users\isaac\.local\bin\claw.cmd`](C:\Users\isaac\.local\bin\claw.cmd)

not plain `claude.exe`, if full provider switching is expected inside the session.

### Behavior B: In-session command

Inside the running session, add a custom command:

- `/zmodel`

Examples:

- `/zmodel` shows available verified Z.ai models
- `/zmodel glm-5.1` selects that model for the main agent
- `/zmodel glm-4.5-air` switches to a cheaper faster Z.ai model

Also add a matching Anthropic switch-back command:

- `/amodel opus`
- `/amodel sonnet`
- `/amodel haiku`

### Behavior C: Apply on next turn

The command should not try to swap models in the middle of the current completion.

It should:

- update the current session's selected main model
- acknowledge the change
- use the new model starting with the next assistant turn

### Behavior D: Status visibility

Jarvis should expose the active route clearly.

Examples:

- `Active main model: anthropic/claude-opus-4-6`
- `Active main model: zai/glm-5.1`

This should appear in:

- the command response
- optional status line output
- optional `/zmodel` with no args

## Architecture

### 1. Gateway remains the model router

[`C:\Users\isaac\.claude\multi-provider\server.mjs`](C:\Users\isaac\.claude\multi-provider\server.mjs)
already resolves routes from a `model` string such as:

- `anthropic/claude-sonnet-4-6`
- `zai/glm-5.1`
- `openai/gpt-5.4`

This should stay the central place where model IDs become upstream provider calls.

### 2. Add session-scoped main-model state

Right now the gateway mostly routes per-request based on the model passed in.

For main-agent switching, add persistent session state:

- keyed by Claude session ID
- stores `activeMainModel`
- stores `lastChangedAt`
- optionally stores `changedBy`

Suggested new file:

- [`C:\Users\isaac\.claude\multi-provider\main-session-state.json`](C:\Users\isaac\.claude\multi-provider\main-session-state.json)

Example shape:

```json
{
  "sessions": {
    "76045b26-40bd-4f34-8990-2084ded4999d": {
      "activeMainModel": "zai/glm-5.1",
      "lastChangedAt": "2026-04-01T23:59:59Z"
    }
  }
}
```

### 3. Add a command/MCP control plane

There are two viable ways to control the active main model from within a session:

#### Option A: Slash command skill

Create a command skill under:

- [`C:\Users\isaac\.claude\commands\zmodel\`](C:\Users\isaac\.claude\commands\zmodel)
- [`C:\Users\isaac\.claude\commands\amodel\`](C:\Users\isaac\.claude\commands\amodel)

The command would call a control script/tool that updates session state.

Pros:

- Feels natural in-session
- Easy to document
- Low surface area

Cons:

- Needs a control script or MCP tool behind it

#### Option B: Dedicated MCP tool

Create a small MCP server with tools like:

- `get_main_agent_model`
- `set_main_agent_model`
- `list_zai_main_models`

Pros:

- Cleaner structured control
- Easier to consume from commands and automation later

Cons:

- Slightly more moving pieces

Best path:

- Build the MCP tool first
- Wrap it with slash commands second

### 4. Override the main model on next request

This is the critical behavior.

The proxy should inspect incoming Claude API requests and determine:

- did Claude explicitly ask for a `model` value
- is this one of the main alias slots
- is there a session-specific override active

Recommended rule:

1. If the request explicitly uses a fully qualified provider model like `zai/glm-5.1`, use it directly.
2. If the request uses an Anthropic alias-like entry (`sonnet`, `opus`, `haiku`) and no session override is active, use normal alias routing.
3. If a session override exists for the main agent, rewrite the outgoing model route to the chosen Z.ai model for normal assistant turns.

Important nuance:

Do not let this accidentally rewrite:

- provider-pinned subagent runs
- background worker jobs
- MCP bridge child workers
- explicit one-off `--model` CLI invocations meant to bypass the session route

### 5. Preserve tool behavior

This design keeps `claude.exe` as the harness, so the following should keep working:

- built-in Claude tools
- MCP tools
- hooks
- commands
- skills
- Chrome integration
- existing JARVIS shell workflow

For Z.ai main-agent turns, the system should behave as:

- Claude Code harness
- Z.ai brain

## Implementation Plan

### Phase 1: Session-state plumbing

Goal:

- add a persistent main-model registry by Claude session

Changes:

- update [`C:\Users\isaac\.claude\multi-provider\shared.mjs`](C:\Users\isaac\.claude\multi-provider\shared.mjs)
  to add helpers for reading and writing main-session state
- define a stable state file location
- add safe JSON read/write
- add file locking or atomic write pattern if needed

Deliverables:

- `readMainSessionState(sessionId)`
- `writeMainSessionState(sessionId, model)`
- `clearMainSessionState(sessionId)`

### Phase 2: Proxy request override

Goal:

- make the gateway honor session-specific main-model overrides

Changes:

- update [`C:\Users\isaac\.claude\multi-provider\server.mjs`](C:\Users\isaac\.claude\multi-provider\server.mjs)
- inspect headers such as session ID
- determine whether the request is a normal main-agent turn
- if so, rewrite the routed model to the active session override

Deliverables:

- session-aware routing for main turns
- logs that show effective model selection

Suggested log line:

- `session=... requested=opus effective=zai/glm-5.1 route=zai`

### Phase 3: Control MCP server

Goal:

- let the running session change its own active main model

Suggested new file:

- [`C:\Users\isaac\.claude\multi-provider\main-model-mcp.mjs`](C:\Users\isaac\.claude\multi-provider\main-model-mcp.mjs)

Tools:

- `list_main_agent_models`
- `get_main_agent_model`
- `set_main_agent_model`
- `clear_main_agent_model`

Behavior:

- `list_main_agent_models` returns verified Z.ai models from [`config.json`](C:\Users\isaac\.claude\multi-provider\config.json)
- `set_main_agent_model` validates the model and binds it to the current session ID
- `get_main_agent_model` shows the current effective main model
- `clear_main_agent_model` removes the override and returns to the default alias route

### Phase 4: Slash commands

Goal:

- make the feature feel native enough for normal use

Suggested commands:

- [`C:\Users\isaac\.claude\commands\zmodel\SKILL.md`](C:\Users\isaac\.claude\commands\zmodel\SKILL.md)
- [`C:\Users\isaac\.claude\commands\amodel\SKILL.md`](C:\Users\isaac\.claude\commands\amodel\SKILL.md)

Suggested behavior:

- `/zmodel`
  prints available verified Z.ai models and current selection
- `/zmodel glm-5.1`
  selects `zai/glm-5.1`
- `/amodel opus`
  returns the main session to Anthropic Opus
- `/amodel sonnet`
  returns the main session to Anthropic Sonnet

Optional:

- `/mainmodel`
  displays the current effective route and provider

### Phase 5: Better `/model` coexistence

Goal:

- keep Claude's native `/model` command useful without overpromising

Approach:

- keep `opus`, `sonnet`, and `haiku` working
- use the current proxy alias mapping to control what those point at in proxy sessions
- optionally set `ANTHROPIC_CUSTOM_MODEL_OPTION` to the current selected Z.ai model

This would let the picker show:

- `opus`
- `sonnet`
- `haiku`
- one custom Z.ai model slot

But this is additive only. It does not replace `/zmodel`.

### Phase 6: Status line integration

Goal:

- make the active main model visible at a glance

Possible file:

- [`C:\Users\isaac\.claude\statusline.sh`](C:\Users\isaac\.claude\statusline.sh)

Add:

- current provider
- current main model

Example:

- `jarvis | main: zai/glm-5.1`

## Exact File Touchpoints

Files very likely to change:

- [`C:\Users\isaac\.claude\multi-provider\server.mjs`](C:\Users\isaac\.claude\multi-provider\server.mjs)
- [`C:\Users\isaac\.claude\multi-provider\shared.mjs`](C:\Users\isaac\.claude\multi-provider\shared.mjs)
- [`C:\Users\isaac\.claude\multi-provider\config.json`](C:\Users\isaac\.claude\multi-provider\config.json)
- [`C:\Users\isaac\.claude\multi-provider\session-settings.json`](C:\Users\isaac\.claude\multi-provider\session-settings.json)
- [`C:\Users\isaac\.claude\settings.local.json`](C:\Users\isaac\.claude\settings.local.json)

New files likely needed:

- [`C:\Users\isaac\.claude\multi-provider\main-model-mcp.mjs`](C:\Users\isaac\.claude\multi-provider\main-model-mcp.mjs)
- [`C:\Users\isaac\.claude\multi-provider\main-session-state.json`](C:\Users\isaac\.claude\multi-provider\main-session-state.json)
- [`C:\Users\isaac\.claude\commands\zmodel\SKILL.md`](C:\Users\isaac\.claude\commands\zmodel\SKILL.md)
- [`C:\Users\isaac\.claude\commands\amodel\SKILL.md`](C:\Users\isaac\.claude\commands\amodel\SKILL.md)

Files that should not be relied on for this feature:

- [`C:\Users\isaac\.claude\settings.json`](C:\Users\isaac\.claude\settings.json)

Reason:

- Claude Code places a special self-config guard on the primary settings file.
- Normal mutable config for this feature should live in local/session layers instead.

## Validation Rules

The selected Z.ai model must:

- exist in the verified catalog
- be enabled in [`config.json`](C:\Users\isaac\.claude\multi-provider\config.json)
- be available on the account scan

Do not let `/zmodel` accept arbitrary strings by default.

Safe accepted values:

- `glm-4.5`
- `glm-4.5-air`
- `glm-4.6`
- `glm-4.7`
- `glm-5`
- `glm-5-turbo`
- `glm-5.1`

Resolve them to:

- `zai/glm-4.5`
- `zai/glm-4.5-air`
- `zai/glm-4.6`
- `zai/glm-4.7`
- `zai/glm-5`
- `zai/glm-5-turbo`
- `zai/glm-5.1`

## Risks

### Risk 1: Mid-session model semantics

Claude Code may assume certain Anthropic-family capabilities when enabling features like:

- effort levels
- thinking
- tool behavior nuances

Mitigation:

- apply the switch on the next turn only
- keep a capability map in the proxy
- treat unsupported features conservatively

### Risk 2: Session identity ambiguity

The proxy must reliably know which Claude session is making the request.

Mitigation:

- use a stable session ID header if present
- fall back to session-scoped launcher env only if needed
- log effective session ID in proxy traces

### Risk 3: Overriding the wrong requests

If the proxy rewrites every request blindly, it could break:

- subagents
- explicit child workers
- one-off CLI tests

Mitigation:

- only apply session override to recognized main-agent turns
- never rewrite already fully qualified provider model strings

### Risk 4: Expectations around `/model`

Users may expect the native picker itself to show all Z.ai entries.

Mitigation:

- document that `/zmodel` is the full Z.ai selector
- keep `/model` for the stock alias families plus maybe one custom slot

## Rollback Plan

If the feature misbehaves, rollback should be fast and low-risk.

Rollback steps:

1. Disable the main-model override logic in [`server.mjs`](C:\Users\isaac\.claude\multi-provider\server.mjs)
2. Remove or ignore [`main-session-state.json`](C:\Users\isaac\.claude\multi-provider\main-session-state.json)
3. Disable the MCP server or slash commands
4. Keep `claw.cmd` routing through the proxy as before
5. Fall back to the existing alias-based routing

This should restore the current multi-provider baseline without affecting:

- Anthropic OAuth sessions in normal `claude.exe`
- existing subagent bridge behavior
- Z.ai child workers

## Recommended Order Of Work

Best sequence for implementation night:

1. Add session-state helpers in `shared.mjs`
2. Add proxy override logic in `server.mjs`
3. Add a simple MCP tool for `set/get/list`
4. Test by manually setting a session override with a script
5. Add `/zmodel`
6. Add `/amodel`
7. Add status visibility
8. Only then consider `/model` custom-slot polish

## Testing Checklist

### Basic switch test

1. Start Jarvis with `claw`
2. Ask a simple question
3. Run `/zmodel glm-5.1`
4. Ask another simple question
5. Verify the proxy logs show `effective=zai/glm-5.1`

### Switch-back test

1. Run `/amodel opus`
2. Ask another question
3. Verify the proxy logs show `effective=anthropic/claude-opus-4-6`

### Tool-use test

1. Switch to `glm-5-turbo`
2. Ask Jarvis to run a simple MCP tool
3. Confirm tools still work

### Persistence test

1. Switch to `glm-4.7`
2. Continue conversation
3. Confirm next turn still uses `glm-4.7`

### Resume test

1. Resume the same session
2. Confirm whether the session override persists
3. Decide whether persistence across resume is desired or should be cleared

### Failure test

1. Set a bogus model manually in the state file
2. Confirm the proxy fails gracefully
3. Confirm it can fall back to the default route

## Open Questions To Resolve During Implementation

### Question 1

Should the override persist across `/resume` for the same session?

Recommended answer:

- yes, for the same session ID

### Question 2

Should `/zmodel` update only the current session, or also the launcher defaults?

Recommended answer:

- current session only

Reason:

- less surprising
- lower blast radius
- no need to edit guarded global settings

### Question 3

Should `/model` aliases be rebound dynamically to the selected Z.ai model?

Recommended answer:

- no

Reason:

- too confusing
- better to keep `/model opus|sonnet|haiku` stable
- let `/zmodel` be the explicit provider switch

## What Not To Do

- Do not patch Claude Code's binary first.
- Do not try to make `/model` enumerate every Z.ai model before the switching backend works.
- Do not store this mutable feature state in [`settings.json`](C:\Users\isaac\.claude\settings.json).
- Do not force a mid-generation provider swap.
- Do not rewrite subagent model strings unintentionally.

## Best Practical End State

The best realistic version of this feature is:

- Jarvis runs through the proxy-backed launcher
- Claude Code remains the harness
- Anthropic and Z.ai are both available
- `/zmodel <verified-zai-model>` switches the main agent to Z.ai
- `/amodel <opus|sonnet|haiku>` switches back
- the switch applies on the next turn
- tools, MCPs, hooks, and commands still work
- `/model` remains useful, but `/zmodel` is the real full-selector command

That delivers the real outcome you want without depending on unsupported Claude internals.
