# JARVIS Multi-Provider Subagents

This file is the operational guide for JARVIS when delegating work across Anthropic, Z.ai, and OpenAI child workers.

## What this system is

- Native Anthropic workers:
  - Run through normal `claude.exe` with Anthropic OAuth.
- Z.ai workers:
  - Run through `claude.exe` as the harness.
  - Claude Code sends requests to the local multi-provider gateway.
  - The gateway routes those requests to Z.ai.
- OpenAI workers:
  - Do **not** run through Claude Code as the harness.
  - They run through `codex exec` using the local Codex ChatGPT OAuth login.

## Main-agent switching in proxy-backed Claude sessions

- In a `claw` session, the main agent can be switched per session.
- Commands:
  - `/zmodel`
    - Shows the current main-agent route and the verified Z.ai roster.
  - `/zmodel glm-5.1`
    - Pins the current running session to `zai/glm-5.1` on the next turn.
  - `/amodel opus`
    - Pins the current running session to `anthropic/claude-opus-4-6` on the next turn.
  - `/mainmodel`
    - Shows the current effective main-agent route for the session.
- The proxy stores this override in `C:\Users\isaac\.claude\multi-provider\main-session-state.json`.
- The proxy-backed custom `/model` picker slot is also updated to the most recently selected Z.ai model.
- This switching is session-scoped. It does not mutate your protected global Claude settings file.

## Harness and tool behavior

- Anthropic child workers:
  - Use Claude Code as the harness.
  - Use the normal Claude tool environment.
- Z.ai child workers:
  - Also use Claude Code as the harness.
  - They keep the normal Claude-style tool environment because the process is still `claude.exe`.
  - They are the closest external workers to native Claude subagents.
- OpenAI child workers:
  - Use Codex CLI as the harness, not Claude Code.
  - They do **not** automatically inherit all Claude MCP tools or the exact Claude tool runtime.
  - Treat them as Codex workers running in the same filesystem/workdir, but not as full Claude-harness workers.

## Practical implication

- If a task depends on the exact Claude Code harness and Claude MCP/server tool environment, prefer:
  - `sonnet`
  - `opus`
  - `haiku`
  - any `zai/...` model
- If a task is a strong coding/reasoning task that can run well in Codex CLI, prefer:
  - `openai/gpt-5.4`
  - `openai/gpt-5-codex-mini`
  - `openai/gpt-5.1-codex-mini`

## Primary tools

- `list_multi_provider_models`
  - Lists the currently configured provider/model catalog from `catalog.json`.
- `run_multi_provider_subagent`
  - Runs a child worker synchronously and waits for the result.
- `start_multi_provider_subagent`
  - Starts a child worker in the background and returns a `job_id`.
- `get_multi_provider_subagent_status`
  - Checks whether a background child worker is `queued`, `running`, `completed`, or `failed`.
- `get_multi_provider_subagent_result`
  - Fetches the final output for a background child worker.

## How to use the tools

- To inspect the roster:
  - Call `list_multi_provider_models`
- To block and wait for the answer:
  - Call `run_multi_provider_subagent`
  - Pass `model`, `prompt`, and optionally `cwd`
- To run in the background:
  - Call `start_multi_provider_subagent`
  - Save the returned `job_id`
  - Later call `get_multi_provider_subagent_status`
  - When done, call `get_multi_provider_subagent_result`

## Prompting rules for external workers

- Always pass a self-contained prompt.
- Include:
  - the task
  - the expected output format
  - important files or directories
  - any constraints the worker must follow
- Do not assume the worker shares all parent conversational context.
- For external background jobs, make the handoff prompt more explicit than for native Claude subagents.

## Verified Z.ai roster

These Z.ai models were discovered from the live account API and each returned `OK` to the prompt `Reply with exactly OK` through the Anthropic-compatible endpoint:

- `zai/glm-4.5`
- `zai/glm-4.5-air`
- `zai/glm-4.6`
- `zai/glm-4.6v`
- `zai/glm-4.7`
- `zai/glm-5`
- `zai/glm-5-turbo`
- `zai/glm-5.1`

Not added yet:

- `zai/glm-5v-turbo`
  - This was checked separately and is not currently enabled for the account on the coding endpoint.

Source of truth:

- `C:\Users\isaac\.claude\multi-provider\zai-model-scan.json`
- `C:\Users\isaac\.claude\multi-provider\catalog.json`

## Current non-Z.ai models

- Anthropic OAuth:
  - `sonnet`
  - `opus`
  - `haiku`
- OpenAI Codex OAuth:
  - `openai/gpt-5.4`
  - `openai/gpt-5-codex-mini`
  - `openai/gpt-5.1-codex-mini`

## Suggested usage patterns

- Fast cheap Z.ai worker:
  - `zai/glm-4.5-air`
- Balanced default Z.ai worker:
  - `zai/glm-5-turbo`
- Strongest verified Z.ai worker:
  - `zai/glm-5.1`
- Strongest OpenAI Codex worker:
  - `openai/gpt-5.4`
- Faster OpenAI Codex worker:
  - `openai/gpt-5-codex-mini`

## Delegation guidance

- Use synchronous delegation when the parent must block on the answer immediately.
- Use background delegation for long-running research, coding, or multi-file work.
- Always include a self-contained prompt. External child workers do not inherit parent state as richly as native Claude subagents.
- Prefer exact model strings when you want deterministic routing.
- Use aliases only when you intentionally want the config owner to be able to remap them later.

## Current aliases

- `default` -> `zai/glm-5-turbo`
- `sonnet` -> `zai/glm-5-turbo` for the multi-provider launcher only
- `opus` -> `zai/glm-5`
- `haiku` -> `zai/glm-4.5-air`
- `fast` -> `zai/glm-4.5-air`
- `latest` -> `zai/glm-5.1`
- `openai` -> `openai/gpt-5.4`
- `openai-fast` -> `openai/gpt-5-codex-mini`

## Test runs

### Simple synchronous Z.ai test

- Tool:
  - `run_multi_provider_subagent`
- Arguments:
  - `model: "zai/glm-5-turbo"`
  - `prompt: "Reply with exactly OK"`
  - `cwd: "C:\\"`
- Expected:
  - output contains `OK`

### Simple synchronous Codex test

- Tool:
  - `run_multi_provider_subagent`
- Arguments:
  - `model: "openai/gpt-5.4"`
  - `prompt: "Reply with exactly OK"`
  - `cwd: "C:\\"`
- Expected:
  - output contains `OK`

### Background Z.ai test

- Step 1:
  - call `start_multi_provider_subagent`
  - use `model: "zai/glm-5-turbo"`
  - use `prompt: "Reply with exactly OK"`
- Step 2:
  - save the returned `job_id`
- Step 3:
  - call `get_multi_provider_subagent_status`
  - expect `queued` then `running`
- Step 4:
  - call `get_multi_provider_subagent_result`
  - expect final output `OK`

### Background Codex test

- Step 1:
  - call `start_multi_provider_subagent`
  - use `model: "openai/gpt-5.4"`
  - use `prompt: "Reply with exactly OK"`
- Step 2:
  - save the returned `job_id`
- Step 3:
  - call `get_multi_provider_subagent_status`
- Step 4:
  - call `get_multi_provider_subagent_result`
  - expect final output `OK`

## What has already been verified

- `zai/glm-4.5-air` returned `OK`
- `zai/glm-5.1` returned `OK`
- `zai/glm-5-turbo` returned `OK`
- `openai/gpt-5.4` returned `OK`
- Background runs for Z.ai and OpenAI completed successfully through the MCP job flow

## Refreshing the Z.ai roster

If the account changes, re-run a scan against:

- `node C:\Users\isaac\.claude\multi-provider\scan-zai-models.mjs`

Then update:

- `config.json`
- `zai-model-scan.json` is rewritten by the scan script
- `catalog.json` by running `node C:\Users\isaac\.claude\multi-provider\generate-subagents.mjs`

## Important limitations

- External child workers are not identical to native Claude subagents.
- Z.ai workers are closest to native because they still use Claude Code as the harness.
- OpenAI workers use Codex CLI and therefore are not a full Claude-harness replacement.
- Parent-child context inheritance is weaker than native Claude subagents, so handoff prompts should be explicit.
