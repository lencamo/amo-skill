---
name: amo-deliver
description: Coordinate lightweight or staged feature delivery, resume active branch work, or run final acceptance and closeout (risk-proportionate independent review, verified repairs, and release handoff). Do not use for standalone questions, pre-coding design only, or standalone read-only review without delivery closeout.
metadata:
  version: '0.22.0'
---

# Amo Deliver

Coordinate feature delivery from lightweight changes to staged rollouts and close out finished branches cleanly with risk-proportionate review, verified repairs, and deployment handoff.

## Shared Output Marker

Prefix final branch closeout or major stage transition summaries inline with `📦 [amo-deliver]`. Omit the marker and template on intermediate repair updates, side questions, or push-only confirmations.

## Use When

- Coordinating end-to-end or multi-stage feature delivery, or resuming an active branch/workspace.
- Wrapping up completed branch/feature work: local experience handoff, final review, feedback convergence, or authorized push/delivery.

## Do Not Use

- Standalone pre-coding design or diagnosis without delivery coordination (`amo-design`).
- Standalone read-only code review or feedback check without closeout (`amo-review`).

## Delivery Mode & Coordination

Select mode by behavioral risk, not file count (read [modules.md](references/modules.md) only when coordinating multi-stage work):

- **Lightweight**: requirements and boundary are clear; combine scope check → `amo-implement` & focused verification → risk-based review below → closeout.
- **Staged**: connected multi-module business flows, schema/data cutovers, critical auth/money protections, or unresolved UI/product checkpoints; track only active stages in the project's designated task record without creating parallel status docs.
- **Push-only**: when the user only asks to push an already-verified branch with no new invalidating edits, confirm branch/remote/commits and push within authorization immediately—never restart review or test suites.

## Parallel-Branch Compatibility

- Before final review at full branch closeout, compare the current delivery candidate with reviewed, closed-out, pushed revisions of other unmerged branches. Establish eligibility from existing delivery records, regardless of author. Alignment with the target branch alone is insufficient.
- For overlapping changes, inspect diffs and shared contracts; trial integration as needed in a disposable isolated repository, cumulatively when the intended order is known. Leave source branches and worktrees untouched during the trial.
- Choose the fixing branch by code ownership and impact. Apply independently resolvable fixes suited to the current branch and verify both standalone behavior and compatibility. Otherwise report the branch, location, reason, and proposed change; decisions or cross-branch integration follow existing authorization rules.
- Summarize checked versions, coverage gaps, fixes, and outstanding ownership under verification and review. Reuse evidence while checked inputs remain unchanged.

## Risk-Proportionate Review Threshold

Avoid rubber-stamp overhead on tiny tweaks while protecting real risk boundaries:

| Change Profile | Review Path |
| :--- | :--- |
| Display text, comments, docs, or pure presentation/CSS changes without event/selector/contract impact | Reuse `amo-implement` self-checks and page inspection; no independent review needed. |
| **Small follow-up tweak on an already-reviewed branch** (`< 30` changed lines, clear local boundary, no storage-write/migration/concurrency/auth/money/shared-contract impact, covered by focused test or live UI check) | Main session performs targeted `amo-review` check + regression verification directly; **do not** spawn another independent reviewer session. |
| **First closeout of a feature branch**, bounded new logic, or any change touching storage writes/cleanup, migrations, concurrency, permissions, money, or cross-module contracts | Delegate **one** fresh read-only independent reviewer applying `amo-review` or a model-matched CLI review executor (`Codex /review`, native `Claude /code-review`, or read-only `/open-code-review-delegate` on third-party models; read [review-runtime.md](references/review-runtime.md) first). |

### Feedback & Repair Convergence

1. Evaluate returned findings in the coordinating session using `amo-review` Mode B (Feedback Verification): retain unmet requirements and confirmed `Critical`/`High`/`Medium` defects; silently drop false positives and non-blocking `Low` nits without writing a rejection appendix.
2. Repair confirmed defects via `amo-implement` with focused regression checks. Report intermediate repair rounds in **two plain sentences** (what changed + actual self-test result)—never emit full closeout blocks mid-round.
3. Close bounded repairs with implementer regression verification unless the repair itself alters critical protections or complex state transitions. If a second round hits the same underlying issue, stop patching, state the premise shared by the failed fixes, and have the implementer check an observation that would differ if that premise were false. Revise the diagnosis from the result before another repair; if the check is unavailable, surface the evidence gap rather than retrying the same premise.

## Authorization & Closeout Rules

- For UI closeout, require the evidence in [Runtime UI Verification & Handoff](../amo-implement/SKILL.md#runtime-ui-verification--handoff). When work is delegated, the coordinator must inspect the changed-scope images and any approved reference, not only the worker's report; resolve unexplained differences before claiming readiness, and disclose any unverified coverage. Reuse current evidence rather than adding a separate review session or recapturing unchanged states.
- Separate agent verification, user acceptance, `git commit`, `git push`, merge, and deployment; each state-changing Git/server action requires explicit authorization under project rules.
- Ensure target environments for data-dependent views have verified background sync or seed readiness before recommending release merge.

## Output

Match the user's language. Answer follow-ups directly. Emit the compact closeout summary **once** when the branch is ready for user acceptance/push, without duplicating change descriptions across multiple fields:

```text
📦 [amo-deliver] <Branch name & one-sentence delivery verdict>
Changes & scope: <Concise summary of net branch changes>
Verification & review: <Tests/types/live checks + independent review or targeted self-review status & any gaps>
Status & UI entry: <Commit/push state + reachable preview URL/path if UI changed>
Deployment notes: <Env vars (mandatory/defaults), auto vs manual migrations/backfills, build/restart order; or "No extra deployment actions">
```
