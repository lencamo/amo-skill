# Delivery Modules

Use the delivery mode selected in `SKILL.md`. These stages define evidence checkpoints when coordinating complex staged work, not mandatory bureaucracy for routine tasks.

## Lightweight Path

Combine into: confirm scope → `amo-implement` + focused verification → risk-proportionate review (`SKILL.md`) → authorized closeout. Keep only goal, branch/workspace, net changes, verification/review status, UI entry (if any), and Git status in the existing record.

## Staged Path

Select only the rows required by the task and track them in the project's designated task record:

| Stage | Work | Completion Evidence |
| :--- | :--- | :--- |
| 1. Requirements & current state | Inspect real code, data state, and running pages under the right project/identity; separate reusable, changed, new, and unverified capabilities. | Scope inventory, verified sources, and explicit open business questions. |
| 2. Proposal & preview | Use `amo-design` (and `amo-preview` when interactive UI confirmation is needed) to settle flows, contracts, migrations, data readiness, and execution checkpoints. | Approved plan, preview (when applicable), and agreed execution boundary. |
| 3. Real UI | Implement native pages in the target stack (`amo-implement`), checking rendered populated states against the approved design/preview. | Running page entry, screenshots, and UI acceptance (if in UI-first mode). |
| 4. Business & data integration | Connect APIs, persistence, migrations, and scheduled tasks; verify end-to-end flows and key failure paths in an isolated workspace environment. | Connected implementation, data integrity checks, and focused test results. |
| 5. Review, repair & closeout | Run risk-proportionate review (`amo-review`), verify feedback, complete bounded repairs, and deliver final closeout with deployment notes. | Converged review/repair record, user acceptance entry, and authorized Git state. |

## Compact Staged Record Fields

When persisting staged progress in the project's designated location, keep facts concise: Goal & boundary, Confirmed decisions, Working context (branch/workspace/ports), Stage progress (`pending` / `active` / `agent-verified` / `user-accepted` / `blocked`), Review & verification evidence, Active background services/handles, and Next step on resume. Never mark `agent-verified` as `user-accepted`.
