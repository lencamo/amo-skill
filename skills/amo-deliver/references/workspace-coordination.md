# Orca Workspace Coordination

Follow the installed `orca-cli` and `orchestration` skills for dispatch, reporting, recovery and workspace operations.

1. Keep discussion, decisions and receipts in the persistent main workspace. Perform business-code edits, task services, artifact-producing verification and authorized branch operations in the task worktree. Explicitly located documentation/configuration tasks follow their own rules.
2. Use Orca orchestration to create the task worktree and execution session. Pass requirements, acceptance criteria, actual base and authorized scope; name the session with the task identity. Confirm assignment delivery and provide its execution entry. If Orca is unavailable, report the blocker.
3. Reuse the existing assignment and worktree for follow-ups. An executor already in the correct worktree continues directly. Keep one writer; verify the previous executor has stopped before replacement.
4. In the project's existing record outside the task worktree, save the coordinator session ID, execution assignment/session ID, workspace/branch and next recovery step. Update these on handoff.
5. Report milestones, blockers and final results to the coordinator. The coordinator checks scope and evidence, requests missing work from the executor and saves the received summary. Preserve a pending receipt if delivery fails.
6. The lead executor handles review feedback and repairs under the existing review thresholds. Delegation carries only the user's authorized operations.
7. Under explicit cleanup authorization, exclude the persistent main workspace and verify task agents/services have stopped, unfinished work has been handed off, the coordinator received the outcome, and code/configuration/evidence are saved outside the disposable workspace. Retain the workspace if any check is unresolved; unknown liveness is insufficient.
8. Remove only the authorized workspace/branches through Orca and record the result. A merged branch alone does not authorize cleanup.
