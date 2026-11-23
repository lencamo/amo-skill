# Orca and Built-In CLI Review (Claude & Codex)

Read this when delegating independent review through Orca workers or built-in CLI review commands (`Claude /code-review` or `Codex /review`); this runtime is optional unless requested by the user or configured as the default by global/project rules.

## Assignment

- When dispatching via Orca, read the `orchestration` skill and its version-matched runtime guide first. Use a fresh independent reviewer session, honoring the selected reviewer tool, heterogeneous-model preference, and configured model.
- Choose the review executor that matches the assigned client:
  - **Codex built-in review**: run `/review` in an interactive Orca Codex worker, or run non-interactive read-only `codex review --base <base-branch>` (or `--uncommitted` / `--commit <sha>` matching the exact scope) with concise context instructions when appropriate.
  - **Claude Code built-in `/code-review`**: use the built-in `/code-review <effort> <base-sha>..<target-sha>` command (with baseline resolved to the merge base), not legacy GitHub plugins, cloud Code Review, ultrareview, or OCR delegate. Select effort by concrete risk: `low` for bounded low-risk work, `medium` for routine features, `high` for sensitive or complex behavior, and `max` only for specific deep-analysis needs; do not run effort levels in sequence.
  - **Direct `amo-review` fallback**: if a built-in review command does not fit the explicit commit/workspace selection, have the fresh worker apply `amo-review` Mode A directly without spawning another nested reviewer.
- Preserve explicit commit selections and included workspace changes rather than silently substituting another scope.
- Require the worker and any built-in review process to remain strictly read-only—no file edits, test suites, or builds. Once findings return, evaluate them in the coordinating session using `amo-review` Mode B (Feedback Verification) without repeating the full review or writing a second long report.

## Completion and Cleanup

- Follow the runtime's completion protocol, ending the coordinator turn when waiting on an async Orca worker. Wait for actual findings before reporting review completion; return verified results directly without asking the user to copy terminal output.
- On cancellation or resource pressure, stop the assigned worker and owned subprocesses through the runtime's cancellation protocol and confirm exit before claiming they stopped. Preserve unrelated sessions, user takeovers, keep-open terminals, and active development/acceptance services.
- Release proven dedicated Orca terminals cleanly once findings are collected; keep terminal release, temporary-worktree cleanup, and log retention separate. A release failure does not invalidate completed findings or warrant re-running the review.
