---
name: amo-review
description: Read-only functional correctness review and review-feedback verification. Use to check workspace changes, commits, or a feature branch for requirement gaps, logic bugs, and regressions, or to verify existing review comments (validity, consequence if unchanged, and whether action is needed now). Do not use for writing fixes or solution design.
metadata:
  version: '0.13.0'
---

# Amo Review

Perform risk-proportionate static functional review or verify supplied review feedback with concrete code evidence, strictly read-only.

## Shared Output Marker

Prefix standalone review or feedback-verification deliverables inline with `🔍 [amo-review]`.

## Use When

- Checking implemented changes (workspace diff, commit range, or feature branch) for requirement gaps, broken contracts, data/concurrency risks, or regressions.
- Acting as the read-only independent reviewer delegated by `amo-deliver`.
- Verifying existing review feedback from another agent, tool, or colleague to decide validity, real consequence if unchanged, and whether action is necessary now.

## Do Not Use

- Diagnosing a bug to design a fix (`amo-design`) or editing code (`amo-implement`).
- Pure code-style or formatting nitpicks without behavioral impact.

## Review Scope & Read-Only Guardrail

- Resolve scope explicitly: **Workspace** (staged + unstaged + untracked against `HEAD`), **Specified commits**, or **Feature branch** (`merge-base(base, target)..target`, judging net final state rather than intermediate commits).
- Strictly read-only: use read-only Git/file inspection; do not modify files, switch branches, run test suites/builds, or spawn nested reviewers unless explicitly instructed.

## Mode A: Scoped Functional Review

1. Classify depth by behavioral risk, not file count:
   - Display-only text/prose: check replacement coverage and unintended edits.
   - Bounded logic/state changes: trace changed inputs, handlers, direct callers, async response ownership, and persistence/cleanup failure paths.
   - Permissions, money, migrations, or concurrency: trace protection boundaries and failure paths thoroughly. Consult [stack-checks.md](references/stack-checks.md) only for triggers present in the diff.
   - For WeChat mini program UI changes, check [target-specific layout and controls](references/stack-checks.md#wechat-mini-program-ui) for reachable regressions.
2. Report only concrete defects with a reachable trigger, violated contract, observable wrong result, severity (`Critical` / `High` / `Medium` / `Low`), and exact `file:line`. Distinguish regressions from pre-existing issues. Sufficient static evidence can establish a defect without runtime reproduction. When confirmation requires missing runtime evidence, list a verification gap and the smallest decisive check for the implementer instead of a confirmed defect.
3. A clean review is valid: if no verified defects exist, return a concise no-findings verdict with reviewed scope and any unverified runtime gaps. Never invent filler findings.

## Mode B: Review Feedback Verification

When evaluating supplied review comments (either standalone or inside `amo-deliver` coordination):

1. Treat each comment as an unverified claim, regardless of source or severity label.
2. Verify trigger reachability, existing guards, and project constraints against the target code (inspecting only disputed paths rather than re-auditing the whole diff). Accept sufficient static proof; when decisive runtime evidence is missing, mark the claim `unverified` and specify the check the implementer needs to run, preserving the read-only boundary.
3. Classify each item's status (`confirmed` / `partly confirmed` / `refuted` / `unverified`) and action decision:
   - **Required now**: violates current requirements, acceptance criteria, or critical data/security protections.
   - **Can defer**: real limitation whose impact does not block current scope (state concrete remaining impact).
   - **Currently unnecessary**: trigger verified absent or claim refuted.
   - **Unverified**: decisive runtime/prod evidence is missing.

## Output

Match the user's language and keep output concise. Answer follow-up questions directly without repeating the full report.

For **Scoped Functional Review**:

```text
🔍 [amo-review] <One-sentence conclusion (e.g., No blocking findings / N must-fix issues)>
Scope: <baseline..target or workspace>
Must fix: <Critical/High/Medium items with trigger, impact, and file:line — omit if none>
Suggested: <Low-impact items — omit if none>
Verification & gaps: <Reused evidence and unverified areas>
```

For **Standalone Feedback Verification**:

```text
🔍 [amo-review] Feedback verdict: <Summary of what requires action now>
```

| Issue | Action needed now? | Consequence & evidence if unchanged |
| :--- | :--- | :--- |
| Short summary | Required now / Can defer / Unnecessary / Unverified | Decisive condition, real impact, and `file:line` |
