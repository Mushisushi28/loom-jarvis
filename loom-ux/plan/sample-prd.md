# PRD: Sample Workstream for Lint Test

**Status:** Draft
**Date:** 2026-04-28
**Author:** JARVIS main thread
**Tier:** Workstream
**Parent project:** loom-plan
**Codex critic verdict:** PENDING

---

## 1. Problem statement

JARVIS dispatches subagents without a structured PRD, leading to vague specs and broken output. Today the failure looks like specs landing without measurable criteria, builds shipping without verification, and projects rolling forward with no parent linkage.

## 2. Goal

Every Loom plan flows through the same write -> lint -> Codex critique -> revise -> ship procedure.

## 3. Non-goals

- Replacing the existing task board format
- Adding a separate ticketing system

## 4. User personas

- **Operator persona** JARVIS main thread: needs to author plans quickly without skipping discipline
- **End-user persona** Isaac on Telegram: gets specs that already passed lint and Codex critique before they hit his inbox

## 5. Success criteria

1. 100 percent of new PRDs pass `loom-plan lint` before Codex critique
2. 95 percent of PRDs land a Codex verdict within 30 minutes of lint pass
3. Zero PRDs enter build phase with verdict line equal to PENDING

## 6. Architecture overview

```
[author agent] --> [prd-template.md] --> [lint script] --> [Codex critic] --> [Isaac approval] --> [build phase]
```

The author writes a PRD from the template, runs `loom-plan lint`, addresses failures, dispatches Codex critic, surfaces verdict to Isaac. Isaac approves; build phase begins. Workers execute with verification-before-completion gating.

## 7. Risks and mitigations

| # | Risk | Likelihood | Impact | Mitigation |
|---|------|-----------|--------|------------|
| 1 | Lint script has false positives | Med | Med | Tune regex thresholds; allow override comment |
| 2 | Codex critic too strict | Low | Med | Treat verdict as advisory unless BLOCKER count >= 2 |
| 3 | Authors skip lint to ship faster | Med | High | Wire lint into a pre-commit-style hook on plan dispatch |

## 8. Phases

### Phase 1 - Spec ratified - 2026-04-28 to 2026-04-28
- Deliverable: this PRD with Codex verdict line filled in
- Owner: JARVIS main thread

### Phase 2 - Build - 2026-04-29 to 2026-04-30
- Deliverable: working lint script + template + critic prompt
- Owner: mp-zai-glm-5-turbo worker

### Phase 3 - Verify and ship - 2026-05-01 to 2026-05-02
- Deliverable: smoke pass on 3 sample PRDs, Codex code review pass
- Owner: orchestrator

### Phase 4 - Retro and roll-up - 2026-05-03 to 2026-05-03
- Deliverable: postmortem entry; rollup to parent project loom
- Owner: JARVIS root

## 9. Open questions for Isaac

- Should lint be a blocking gate or warning?
- Should Codex verdict be required to ship?

## 10. Codex critic verdict

VERDICT: ship
WEAKNESSES:
- none material
MISSING:
- none
STRONGER ALTERNATIVE: none
DATE: 2026-04-28
MODEL: mp-openai-gpt-5-4 (extra high effort)
