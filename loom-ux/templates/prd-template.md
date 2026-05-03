# PRD: <Workstream Name>

**Status:** Draft
**Date:** YYYY-MM-DD
**Author:** <agent-id or human>
**Tier:** Workstream | Project | Initiative
**Parent project:** <link to parent PRD or "none">
**Codex critic verdict:** PENDING

---

## 1. Problem statement

What is broken, missing, or under-served today? Two to four sentences. Reference concrete failures, customer asks, or backlog items. No solution language here.

## 2. Goal

One sentence. The single thing this workstream exists to achieve. If you need two sentences, you need two PRDs.

## 3. Non-goals

Bullet list. At least two items. What this workstream is explicitly NOT trying to solve, even though it might look related. Saves you from scope creep and from reviewers asking "but did you handle X."

- Non-goal one
- Non-goal two

## 4. User personas

Who feels the pain and who feels the win. At least one per side.

- **Operator persona** (e.g. "JARVIS main thread"): what they need to do, what they currently struggle with.
- **End-user persona** (e.g. "Isaac on Telegram"): what changes for them.

## 5. Success criteria

Measurable. Each criterion has a verb and a number (or a binary observable). At least three. Bad: "improve reliability." Good: "subagent dispatch returns within 10s for 95 percent of dispatches over a 7-day window."

1. Verb + number criterion one
2. Verb + number criterion two
3. Verb + number criterion three

## 6. Architecture overview

Required: at least one ASCII diagram or flow. Show component boundaries, data flow direction, ownership. If the workstream touches three subsystems, the diagram has three boxes plus arrows.

```
[Source] --> [Loom adapter] --> [Worker pool]
                                    |
                                    v
                              [Verify gate]
                                    |
                                    v
                              [Telegram out]
```

Two to four paragraphs of prose explaining the diagram, the choice of components, and what runs where.

## 7. Risks and mitigations

At least three risks. Each risk has a one-line description and a one-line mitigation. If a risk has no mitigation, mark it OPEN and surface in section 9.

| # | Risk | Likelihood | Impact | Mitigation |
|---|------|-----------|--------|------------|
| 1 | Risk one | High/Med/Low | High/Med/Low | How we shrink it |
| 2 | Risk two | ... | ... | ... |
| 3 | Risk three | ... | ... | ... |

## 8. Phases

Concrete and dated. Each phase has a name, a start date, an end date, a deliverable. No "TBD" inside phase descriptions. If the date is best-effort, mark it `(target)` not `(TBD)`.

### Phase 1 — Spec ratified — YYYY-MM-DD to YYYY-MM-DD
- Deliverable: this PRD with Codex verdict line filled in
- Owner: <agent or human>

### Phase 2 — Build — YYYY-MM-DD to YYYY-MM-DD
- Deliverable: working artifact + smoke tests
- Owner: <worker model or human>

### Phase 3 — Verify and ship — YYYY-MM-DD to YYYY-MM-DD
- Deliverable: smoke pass, Codex code review pass, visual verify pass, marked complete on board
- Owner: orchestrator

### Phase 4 — Retro and roll-up — YYYY-MM-DD to YYYY-MM-DD
- Deliverable: postmortem entry + memory write linking to parent project
- Owner: JARVIS root

## 9. Open questions for Isaac

Even if the list is empty, the section is required (write `- (none)`). Open questions must be specific enough that Isaac can answer in one short Telegram message.

- Question one
- Question two

## 10. Codex critic verdict

Filled in after `loom-plan critique` is run. Format:

```
VERDICT: ship | revise | scrap
WEAKNESSES: <bullet list>
MISSING: <bullet list>
STRONGER ALTERNATIVE: <one paragraph or "none">
DATE: YYYY-MM-DD
MODEL: mp-openai-gpt-5-4 (extra high effort)
```

Until this section is filled in with a real verdict, the PRD MUST NOT enter the build phase.
