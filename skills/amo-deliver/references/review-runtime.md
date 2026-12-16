# Orca and External CLI Review (Codex & Claude Code)

Read this when delegating independent review through Orca workers or CLI review executors; this runtime is optional unless requested by the user or configured as the default by global/project rules.

## Assignment

- When dispatching via Orca, read the `orchestration` skill and its version-matched runtime guide first. Use a fresh independent reviewer session, honoring the selected reviewer tool, heterogeneous-model preference, and configured model.
- Match the review executor to the assigned client and its active model backend:
  - **Codex**: run built-in `/review` in an interactive Orca Codex worker, or run non-interactive read-only `codex review --base <base-branch>` (or `--uncommitted` / `--commit <sha>` matching the exact scope) with concise context instructions when appropriate.
  - **Claude Code on native Claude models (`claude-*`)**: use the built-in `/code-review <effort> <base-sha>..<target-sha>` command (with baseline resolved to the merge base), not legacy GitHub plugins, cloud Code Review, or ultrareview. Select effort by concrete risk: `low` for bounded low-risk work, `medium` for routine features, `high` for sensitive or complex behavior, and `max` only for specific deep-analysis needs; do not run effort levels in sequence.
  - **Claude Code on third-party Anthropic-compatible models (e.g. `glm-*`, `qwen-*`, `deepseek-*` in Claude settings or active model ID)**: when the `ocr` CLI and `open-code-review-delegate` skill are available, prefer single-threaded `/open-code-review-delegate` (`--from <base-sha> --to <target-sha>` or workspace mode) in **strictly read-only mode (skip Step 7 code edits)** to avoid multi-subagent concurrency rate limits while enforcing 100% file-by-file checklist coverage; if `ocr` is unavailable, fall back to `amo-review` Mode A.
  - **Direct `amo-review` fallback**: if a CLI review executor does not fit the explicit commit/workspace selection (e.g. non-contiguous commits), have the fresh worker apply `amo-review` Mode A directly without spawning another nested reviewer.
- Preserve explicit commit selections and included workspace changes rather than silently substituting another scope.
- Require the worker and any review subprocess to remain strictly read-only—no file edits, test suites, or builds. Once findings return, evaluate them in the lead implementation session using `amo-review` Mode B (Feedback Verification) without repeating the full review or writing a second long report.

## Completion and Cleanup

- Follow the runtime's completion protocol, ending the coordinator turn when waiting on an async Orca worker. Wait for actual findings before reporting review completion; return verified results directly without asking the user to copy terminal output.
- On cancellation or resource pressure, stop the assigned worker and owned subprocesses through the runtime's cancellation protocol and confirm exit before claiming they stopped. Preserve unrelated sessions, user takeovers, keep-open terminals, and active development/acceptance services.
- Release proven dedicated Orca terminals cleanly once findings are collected; keep terminal release, temporary-worktree cleanup, and log retention separate. A release failure does not invalidate completed findings or warrant re-running the review.
