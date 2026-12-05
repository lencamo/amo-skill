# Resource-aware execution

Read this before starting memory-intensive verification commands or adding parallel heavy commands. Lightweight reads, edits and Git inspection do not need a resource check. Existing user/project limits and required checks remain authoritative.

## Prepare once

Use `amo-implement`'s actual installation directory from the skill catalog or an explicitly supplied path as `<implement-dir>`; resolve its resources relative to that directory. If the location or helper is unavailable, retain the existing workflow. Run in the workload's execution environment with Python 3.9+; do not install a Python runtime merely for this enhancement.

```text
python3 <implement-dir>/scripts/resource_guard.py status
```

If dependencies are unavailable and installation/network permissions allow it, have the coordinating agent attempt `prepare` once per session:

```text
python3 <implement-dir>/scripts/resource_guard.py prepare
```

This prepares `psutil` and `filelock` from the bundled requirements in a user-owned virtual environment, with a 45-second total deadline and no retries or source builds. It leaves global Python and business-project dependencies unchanged. On Windows, use the available Python launcher instead of assuming `python3` exists. If preparation fails, do not retry or ask the user to install dependencies just to continue the task; retain the existing workflow.

## Execute

Use `run` for CLI test suites, type checks and builds. Supply the original command and arguments after `--`; the helper does not invoke a shell or change worker flags.

```text
python3 <implement-dir>/scripts/resource_guard.py run -- <original-command> <arguments>
```

When a conservative whole-command peak estimate is known from project configuration or previous measurements, provide `--memory-mib <MiB>`. Include all workers and child processes in that estimate; it is a reservation, not an enforced memory limit. Unknown task costs are admitted one at a time while detection works. Independent commands with known budgets may overlap when memory and the CPU-based job cap permit. `--max-jobs 1` preserves a serial requirement; set supported test-worker flags in the original command separately. Do not infer that independent processes imply independent tests or data stores.

Admission emits one JSON event on stderr with `event: amo_resource`:

| Status | Required response |
| --- | --- |
| `admitted` | The command executes once; retain its output and actual exit status. |
| `unknown` | Detection/coordination is unavailable; the original command executes once without added concurrency limits. Preserve existing user/project execution rules. Do not report resource sufficiency. |
| `deferred` | The command did not start. Continue independent work or retry after an existing job finishes; report any required verification still outstanding. |

The default does not wait. Optional `--wait-seconds` allows at most 30 seconds before returning `deferred`; do not build an unlimited polling/retry loop around it. Exit 75 accompanies deferral, but a command can itself return 75: distinguish them using the admission event, never the exit code alone. Do not repeat an executed command after a failure by treating it as a probe failure. A probe has a three-second subprocess timeout; an unavailable coordinator also falls back to the existing execution strategy.

For GUI/browser tools that cannot run through this CLI, inspect `status` before adding a memory-heavy session and coordinate it explicitly with the main agent. Those sessions are not registered as managed jobs. Leave unrelated applications and keep-open development services alone.

## Signals and coordination

- `psutil` supplies cross-platform available memory. Native enhancement uses macOS kernel pressure, Linux memory PSI, or Windows low-memory notification. Missing native signals are reported separately and do not invalidate usable baseline memory information.
- Defaults classify available memory below the greater of 256 MiB or 2% as critical, and below 1 GiB or 8% as high. Native pressure can raise the level. Linux `full avg10` of 1%/10% raises it to high/critical. These are conservative admission heuristics, not equivalent OS pressure measurements.
- Non-normal pressure defers new heavy commands. Normal pressure alone is insufficient: admission also checks reservations, a reserve of the greater of 1 GiB or 10%, and a default job cap of half the logical CPU count (minimum one). A memory estimate is needed for concurrent commands.
- A local file lock makes checking and reservation atomic across cooperating worktrees/clients for the same user. Process creation times distinguish reused PIDs; dead owners are removed. The strictest active job cap is respected. Child RSS only estimates how much reserved memory is already reflected in available memory; this is not an OOM guarantee or a system-wide scheduler.
- State and dependencies live under `~/.cache/amo/resources`, independent of repositories and skill installation paths. All local participants must share the same location; `AMO_RESOURCE_HOME` overrides it for isolated validation. Do not sync this directory between machines. Coordination does not span different users, machines or containers.
- Common cgroup v2 memory limits reduce the Linux baseline; an identified Docker environment without readable limits reports unknown. Other container layouts require environment-specific verification; never substitute host capacity for a known workload limit.

Cancel through the command's execution handle. Normal cancellation forwards termination only to its owned process group/tree and releases its reservation; hard-killed coordinators can leave orphan children, so verify those through the existing execution runtime before starting more work. Helper failures must not replace the command's exit status, skip required checks, or claim successful verification.

Upstream references: [psutil memory](https://psutil.readthedocs.io/stable/#psutil.virtual_memory), [filelock timeouts](https://py-filelock.readthedocs.io/en/stable/how-to.html), [Apple kernel pressure](https://github.com/apple-oss-distributions/xnu/blob/main/doc/vm/memorystatus_notify.md), [Linux PSI](https://docs.kernel.org/accounting/psi.html), [Windows low-memory notification](https://learn.microsoft.com/en-us/windows/win32/api/memoryapi/nf-memoryapi-creatememoryresourcenotification).
