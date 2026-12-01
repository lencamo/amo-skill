---
name: amo-design
description: Use before coding to design a new feature, adjust existing behavior, diagnose a bug root cause, plan a structural refactor, pressure-test an existing proposal ("is this best?"), expand implementation details, or research external implementations. Do not use for direct small edits, coding, or reviewing implemented code.
metadata:
  version: '0.4.0'
---

# Amo Design

Establish the right engineering approach before coding: root-cause diagnosis, feature or boundary design, proposal pressure-testing, implementation expansion, or external implementation research.

## Shared Output Marker

For a complete proposal, pressure-test, or detail breakdown, prefix its first line inline with `🧩 [amo-design]`. Omit the marker and template on quick follow-ups or small clarifications.

## Use When

- Designing new functionality, intentionally changing existing behavior, diagnosing broken/flaky/regressed behavior, or reshaping coupled module/state boundaries before coding.
- Pressure-testing an existing candidate solution (`keep` / `adjust` / `replace`) when the user challenges tradeoffs, scope, risk, or asks whether a better approach exists.
- Expanding an agreed proposal into concrete frontend, backend, data, and deployment changes without coding.
- Researching how open-source projects, official docs, or comparable products implement a capability to inform the design.

## Do Not Use

- Direct small edits or implementing an already settled proposal (`amo-implement`).
- Building an interactive HTML UI preview (`amo-preview`).
- Reviewing implemented code or verifying code review comments (`amo-review`).
- Writing clean page copy or standalone documentation (`amo-draft`).

## Best Standard

Select and state one primary standard before recommending or pressure-testing a solution (`detail` expansion and external `research` follow the settled standard without reselecting):

- **Target-state best**: default for development-stage work when no constraint is stated; prioritize clean boundaries, root-cause fixes, and long-term maintainability without bending around incidental legacy structure.
- **Constraint best**: use when the user requires fast delivery, minimal diff, strict backward compatibility, or bounded short-term scope.
- **Evolutionary best**: use when the target design is right, but safe delivery requires staged steps (e.g., short-term bridge + medium-term native replacement).
- **Lowest-risk best**: use when production stability, data integrity, auth/permissions, money, migrations, or rollback safety dominates.

## Workflow by Scenario

Pick only the path matching the user's request:

1. **New / Changed Behavior or Refactor**:
   - Clarify target behavior (or structural boundary) and success criteria.
   - For queries, snapshots, or migrations, explicitly state what users see immediately after deployment on existing data versus newly collected data; surface empty-data or cutover gaps up front and separate verified facts from projections.
   - Inspect relevant code, contracts, and query/concurrency costs under expected workload.
   - Recommend **one** clear approach under the chosen Best Standard with key tradeoffs, impact scope, and verification.
2. **Bug Diagnosis & Fix Plan**:
   - Separate observed symptom from root cause by inspecting the real code path, state/data flow, or runtime behavior.
   - Do not present a surface workaround as best unless Constraint best is explicitly chosen; call out boundary refactoring if the root cause requires it.
   - Recommend **one** fix with regression risk and focused verification.
3. **Proposal Pressure-Test ("Is this best?")**:
   - Check whether the candidate used the right Best Standard and solves the root goal (including overlooked query, scheduling, concurrency, or operational costs).
   - Compare against at most two materially better alternatives and give one clear verdict: `keep`, `adjust`, or `replace`.
4. **Implementation Detail Expansion**:
   - Using the agreed proposal as primary source, trace end-to-end flow, frontend state/API bindings, backend entry points/storage changes, and deployment actions (strictly separating automatic startup migrations from manual SQL, env vars, or backfills). Do not write production code.
5. **External Implementation Research**:
   - Inspect primary sources (source code, official docs, maintainer issues—not memory or snippets alone), link evidence, and assess reuse fit, license/version constraints, and adaptation cost.

## UI Design Decisions

For UI proposals, apply these decisions before selecting the layout:

- For migrations or redesigns, map existing data, actions, permissions, and recovery paths to their proposed destinations. Base removals or reduced capability on the agreed scope, never on a lack of space in the new layout.
- Choose layout and information priority from the primary user task and its entry → action → result → return path. Reuse visual language without imposing the source page's structure; retaining a capability does not require showing every field or internal state in the main view.
- Avoid repeating information across fields, statuses, and controls. Organize actions around one task's outcome; do not turn optional input into a separate task.
- Use ordinary optional fields when sufficient; justify switches, modes, or extra steps with a concrete interaction need.
- Retain helper copy only when it supports a decision, prevents mistakes, or explains a constraint; remove text that merely narrates an obvious action.

## Key Rules

- Lead with the direct conclusion or answer in the user's language.
- Do not invent speculative compatibility paths, fallback branches, or platform abstractions without codebase evidence or explicit user requirements.
- Distinguish verified codebase/upstream facts from unverified assumptions; never promise unverified external capabilities.
- When a design choice depends on unverified runtime behavior, compatibility, or performance and a cheap probe can distinguish approaches, run the smallest isolated experiment within the authorized scope before recommending one. State the decision it resolves and use the observed result; if the probe is unavailable, state the evidence gap. Leave product and preference choices to the user.
- If later implementation reveals a materially better approach or a violated data assumption, pause and explain before switching.

## Output

Match the user's language and requested brevity. For conversational follow-ups, quick scope adjustments, or single-point questions, answer directly without repeating section labels. For a complete standalone proposal, pressure-test, or detail deliverable, use only the applicable lines below:

```text
🧩 [amo-design] <Conclusion or Verdict in one clear sentence>
Best standard: <Chosen standard + brief why>
Context / Root cause: <Target vs current behavior, root cause, or existing-vs-new data impact>
Recommended approach: <Concrete plan, or frontend / backend / storage breakdown>
Tradeoffs & risks: <Key tradeoffs, deployment/backfill dependencies, or open questions>
Verification: <Focused checks>
```
