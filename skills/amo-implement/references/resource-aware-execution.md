# Resource-aware execution

Run memory-intensive CLI tests, type checks and builds through the executor in the workload's environment. Resolve `<implement-dir>` from the discovered `amo-implement` location and pass the original command after `--`:

```text
python3 <implement-dir>/scripts/resource_guard.py run -- <original-command> <arguments>
```

Keep the original execution handle while queued or running. The executor owns admission, FIFO waiting and recovery; do not add model-chosen preflight thresholds, heap/worker limits or bypass requests. Preserve project execution limits and command independence. Do not generalize a task-specific exception into a shared rule.

Read `event: amo_resource` JSON on stderr alongside command output:

| Status | Action |
| --- | --- |
| `queued` | Keep waiting on the same handle; only pending commands can be admitted automatically. |
| `admitted` | The reservation is held and the command starts once. |
| `completed` | Retain the command output and `exit_code`; failures are not retried. |
| `resource_exhausted` | The resource deadline expired; `executed: false` means the command did not run. Report required verification still outstanding. |
| `resource_error` | Detection or coordination could not recover; retain the reason and execution state. |
| `cancelled` | The owner withdrew its queue entry/reservation and stopped its owned running processes. |

`run` waits up to 600 seconds by default and rechecks about every two seconds. `--wait-seconds <seconds>` changes the finite resource wait, including `0` for one immediate attempt. The deadline does not limit command runtime. Resource terminal failures return 75; a command can also return 75, so distinguish them by events and `executed`, never by exit code alone. Do not wrap this in retry loops or replay commands with an executed or uncertain result. Cancel through the original execution handle, including during waiting.

## Budgets and recovery

- Use `--memory-mib <MiB>` only when an existing whole-command estimate is available; include every worker and child process. It is a reservation, not a heap limit. Otherwise omit it: the executor runs an unknown-cost task alone, samples its process-tree RSS peak and learns a budget with 25% plus 128 MiB margin after a successful, sufficiently sampled completion. Failed, interrupted or incomplete samples do not establish a reliable budget.
- History is local to the machine, project/command, related executables and key configuration signature. Configuration or tool changes invalidate previous estimates, including while queued. Only hashes and resource measurements are retained, not plaintext arguments, credentials or the environment; history is bounded to 128 entries. Sampling can miss short-lived peaks and is not an OOM guarantee.
- Native system pressure is primary: macOS kernel pressure, Linux PSI and Windows low-memory notification. Available memory below 256 MiB also pauses admission. Normal pressure with sufficient whole-command budget permits independent commands to overlap; stable high pressure permits one heavy command. Linux `full avg10` of 1%/10% indicates high/critical pressure.
- Admission accounts for unused reservations and a system buffer of 2% of total memory, bounded to 256 MiB–1 GiB. The default job cap is half the logical CPUs, at least one; respect the strictest active cap, including an existing `--max-jobs 1` requirement. The executor does not modify argv, environment, heap or test-worker settings.
- Critical pressure pauses new commands. After recovery, require ten seconds of continuous valid stable samples, then admit one task; a successful completion under normal pressure restores regular concurrency. High pressure also requires ten stable seconds and need not become normal. Jitter or a sample gap resets stabilization. Missing enhancement signals retain valid baseline metrics with serial admission; missing signals cannot clear known native critical pressure. Unusable memory data never admits work.

## Local coordination and setup

The file lock atomically manages FIFO queue entries and reservations across cooperating clients/worktrees of the same user. No global lock is held while waiting or running commands. PID creation times identify dead/reused owners; cleanup never launches abandoned work. Normal cancellation affects only the owned process group/tree. Hard-killed owners can leave orphan children: verify those through the existing execution runtime before adding work. GUI/browser sessions outside this CLI remain outside its registry; preserve unrelated applications and keep-open services.

State and dependencies live in `~/.cache/amo/resources`; do not sync this directory across devices. `AMO_RESOURCE_HOME` selects an isolated validation directory. Coordination does not span users, machines or containers. Linux cgroup v2 limits constrain both total and available memory; unreadable known container limits cannot be replaced with host capacity. Probes have a three-second timeout; transient coordination failures get finite retries and then fail without executing the command.

Lightweight reads, edits and Git inspection do not need admission. Use Python 3.9+ (the available Python launcher on Windows). `status` is an optional lightweight observation, not an extra model approval step:

```text
python3 <implement-dir>/scripts/resource_guard.py status
```

If dependencies are missing and existing installation/network authorization permits, attempt `prepare` once per session. It prepares bundled `psutil`/`filelock` in a user-owned virtual environment within 45 seconds, without source builds or changes to global Python/project dependencies. Do not retry installation or ask for manual setup/bypass; report an unavailable runtime or failed verification accurately.

```text
python3 <implement-dir>/scripts/resource_guard.py prepare
```
