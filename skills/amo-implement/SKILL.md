---
name: amo-implement
description: Use for WeChat DevTools preview and simulator control, or when implementing an already defined proposal or bounded change and verifying the result, balancing code efficiency, concision, readability, and maintainability while keeping comments high-signal and frontend UI free of conversation or process notes. Do not use for open-ended solution design or standalone code review.
metadata:
  version: '0.24.0'
---

# Amo Implement

Implement and verify a defined proposal or bounded change cleanly, preventing caller breakage, comment noise, frontend content pollution, and scope creep.

## Shared Output Marker

Prefix complete stage or feature implementation summaries inline with `🔨 [amo-implement]`. Omit the marker and template on small agile tweaks or conversational follow-ups.

## Use When

- Opening, detaching or pinning a WeChat DevTools simulator for an existing project.
- Requirements or the repair boundary are already clear and the user asks to implement and verify them.

## Do Not Use

- Open-ended solution design, root-cause diagnosis before coding, or proposal pressure-testing (`amo-design`).
- Standalone functional review or review-feedback verification (`amo-review`).

## Workflow

For WeChat DevTools, read [simulator operations](references/wechat-devtools.md) first. For preview or window control alone, follow only that guide.

1. Confirm scope, project conventions, and existing type contracts. Before changing a shared contract, trace its direct callers, tests, and data producers/consumers together within the repair boundary rather than discovering them piecemeal across review rounds. For UI work, confirm the actual page entry, worktree services, API/data source, and login/access state first.
   - In Orca workspace coordination mode, verify session workspace, execution host, checkout and branch match the task before implementation. Route main-workspace implementation requests through the installed `amo-deliver` skill's “Orca Workspace Coordination (Opt-in)” rules; continue directly in the correct task worktree. Correct mismatches before proceeding.
   - Before editing a new Git-backed task, read [branch overlap scan](references/branch-overlap-scan.md): confirm the latest target branch and run this skill's `scripts/scan_active_branches.py` with `--days 7 --base <actual-target-ref>`. Reuse a current kickoff result; the scan is an overlap warning, not proof of merge compatibility.
   - Before changing queries, data processing, page requests, concurrency, initialization, or caching, read and apply [performance impact checks](references/performance-impact-checks.md) through verification, even when the task skips design.
   - Before implementing or checking WeChat mini program UI, read [layout and verification](references/miniapp-implementation.md).
2. Implement only the changes required by the scope. For an approved UI proposal, pin its version and agreed layout, control hierarchy, defaults, and interactions; map changed surfaces to reference locations, component configurations, and verification evidence in the existing task record, at a detail level proportionate to scope. Identify necessary real-data/API differences rather than silently redesigning it.
   - When the user or this task's approval record specifies a workbench design, read the pinned files directly. Match task ID, surface, page, state and version. For whole-version approval use `confirmed/<vN>/confirmed.json`, its sibling HTML and design snapshot. For page approval use the recorded page and hash in `versions/<vN>/index.html` and scope changes to approved pages. Never substitute a newer draft or treat the live source directory as frozen. Resolve missing or conflicting evidence before implementing the affected UI. Compare the running result against that same reference. Ordinary edits require no workbench service or installation.
3. Self-check requirement completion, preserved behavior, scope discipline, and code hygiene in the diff; fix task-introduced issues immediately without scheduling a separate review for basic requirement completion. When a UI mismatch is found, check other in-scope uses of the same pattern across affected views and platforms.
4. Select verification proportionate to behavioral impact:
   - Run memory-intensive CLI tests, type checks and builds through [resource-aware execution](references/resource-aware-execution.md), keeping its execution handle for automatic waiting and recovery.
   - Display-only text, comments, or prose: inspect diff and replacement coverage; do not run full builds or test suites unless selectors/interpolation/contracts changed.
   - Layout or displayed-field adjustments: inspect the rendered page and bindings; add type/compile checks only as needed.
   - Logic or state changes: run focused one-shot checks covering changed behavior and key regressions, preserving real exit codes and failure logs. Honor mandatory project checks.
   - For behavioral claims, target the key condition that makes the change correct and a realistic failure case that could disprove it. Use evidence from the affected behavior; passing type/build checks alone do not establish runtime correctness.
   - For performance claims, compare equivalent work under comparable conditions and account for run-to-run variation before reporting an improvement.
5. Hand off to `amo-deliver` when a completed feature or branch reaches closeout.

## Key Rules

### Code & Comments

- Reuse existing project patterns and contracts; prefer direct expressions over speculative abstractions or unnecessary type indirection.
- In TypeScript, prefer inference for local variables and internal functions; keep explicit types at public boundaries (DTOs, props, exported signatures, API payloads).
- Comment only non-obvious reasons, business constraints, protocol traps, or workarounds. Never write comments that restate function names/code, narrate steps (`Step 1...`), or add decorative banners.

### Frontend Content

- Render only requested business content. Never leak chat context, proposal rationale, debugging history, or technical caveats into UI copy, subtitles, or tooltips.
- Preserve existing UI states and defaults unless the scope explicitly changes them.

### Stateful Behavior & Persistence Safety

- **Async ownership**: guard late responses/refreshes so closing, reopening, switching filters/accounts, or starting a newer request cannot overwrite current state or clear a newer session on late 401/error.
- **Read-before-write/prune**: when a write or cleanup depends on persisted/upstream data, require the read and shape validation to succeed first; an empty fallback on failure must never overwrite or delete valid existing records.
- **Recovery usability**: locked or failed forms must keep their intended retry/recovery action reachable and enabled.

### Runtime UI Verification & Handoff

- Verify UI changes against representative populated data (permitted real data or explicit local fixture, never judging layout from an empty state alone) using real pointer/keyboard interactions on the rendered entry.
- When reusing UI components, check variants/props, page-level overrides, theme inheritance, and detached overlays where applicable; a component import does not establish its rendered appearance.
- Before capturing UI handoff images, locate the installed `amo-preview` skill and read its bundled `references/screenshot-framing.md`; keep captures comparable with the approved preview when available.
- For an approved UI, use the surface mapping to inspect implementation and reference images at comparable desktop/mobile viewports and states, including affected page bottoms, expanded content, and overlays; first-screen captures alone do not cover these areas. Correct unexplained differences. Record functional verification and visual fidelity separately: tests, builds, and code review do not establish a visual match. Mark uncovered areas as unverified.
- When UI changes are ready for user inspection, include a brief handoff: reachable URL, shortest tab/filter path, what to inspect, current screenshots covering the changed scope when supported, and running service/browser status. Omit UI handoff for backend-only, Git, or doc tasks.

## Output

Match the user's language. For small agile edits or follow-up adjustments, state what changed, verification results, and any live preview URL directly in 2–4 concise lines without boilerplate labels. For a complete feature or stage implementation, use:

```text
🔨 [amo-implement] <One-sentence implementation result>
Main changes:
Verification & UI entry:
Remaining work or gaps:
```
