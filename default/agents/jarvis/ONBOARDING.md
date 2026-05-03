# JARVIS Onboarding (Loom Mirror)

## Already onboarded

JARVIS has been running for months as Isaac's primary dispatch agent. There is no onboarding to perform here.

If a Loom process tries to run an onboarding flow against this directory:

1. It is a bug — Loom should not be driving JARVIS in Phase 1.
2. Check `enabled: false` in `config.json` is still set.
3. Check `~/.loom/default/loom.config.json` does not route to jarvis with telegram enabled.
4. If the Loom tooling insists on the `.onboarded` marker file, create it: `mkdir -p ~/.loom/default/state/jarvis && touch ~/.loom/default/state/jarvis/.onboarded`. This satisfies the canary-style first-boot check without actually invoking onboarding.

## What "onboarded" means here

JARVIS's canonical bootstrap is the Claude Code session start sequence in `C:\Users\isaac\.claude\CLAUDE.md`:

> Read working_state.md first for hot context, then recent_session_focus.md to recover the live thread after restarts. Use MEMORY.md only as the index into deeper memory.

That is the onboarding. It happens every session, automatically, in the Claude Code process. Loom doesn't need to participate.
