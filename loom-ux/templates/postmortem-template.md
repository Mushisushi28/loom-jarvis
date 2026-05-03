# Postmortem: <Workstream / Project / Initiative Name>

**Date:** YYYY-MM-DD
**Author:** <agent-id>
**PRD:** <link to PRD path>
**Tier:** Workstream | Project | Initiative
**Outcome:** Shipped | Cancelled | Pivoted

---

## 1. What was the goal

Restate the goal in one sentence. Reference the PRD's section 2.

## 2. What did we ship

Bullet list of concrete artifacts: file paths, deploy URLs, scheduled tasks, memory entries, board entries.

## 3. Did we hit success criteria

For each criterion in PRD section 5, mark HIT, MISS, or PARTIAL with a one-line evidence link.

1. Criterion one — HIT/MISS/PARTIAL — evidence: <command output / screenshot / metric>
2. Criterion two — ...
3. Criterion three — ...

## 4. What surprised us

Two to four bullets. Things that were not in the PRD and were not in the risks.

## 5. Codex critic verdict (final)

Paste the final Codex verdict. If it said `revise` and we shipped anyway, explain why in a paragraph.

## 6. What goes into the failure-mode catalog

If anything went wrong, file an entry in `vault/00-System/failure_modes.md` and link it here.

## 7. What goes into Mixgram or MemPalace

What lessons should other JARVIS sessions retrieve when working on similar workstreams in the future. List the memory writes.

## 8. Action items rolled up to parent project

If this workstream is part of a larger project, what gets carried forward. Link to parent PRD's open questions or next phase.
