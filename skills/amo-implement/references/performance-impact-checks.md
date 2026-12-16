# Performance impact checks

Reuse relevant findings from design. Assess the impact of the planned change and verify it during implementation. A trigger alone does not require a full benchmark or another reviewer.

## Triggers

- Query scope or shape: history ranges, multiple categories, sorting, deduplication, counts, joins, pagination, indexes, or data-model changes affecting access paths.
- Data work: large fields, details, media reads, per-item I/O, parsing, aggregation, or exports.
- Page requests: initial loads, reused endpoints, side panels, statistics, polling, retries, mounting, or request triggers.
- Execution and resources: sync/async boundaries, concurrent jobs, shared initialization, migrations, caches, connections, or locks.

Keep existing checks for text, comments, and presentation changes that do not affect requests, data processing, or rendering scale. Do not use changed-line count to waive an applicable check.

## Assess before editing

1. Trace direct callers and shared resources to the affected pages, endpoints, and jobs. Compare what each consumer needs with the work performed to supply it, including reused endpoints and combined components.
2. Establish relevant scale from available data or measurements: record count, history span, payload size, request frequency, or concurrency. Label unknowns as assumptions. Consider demonstrated growth or expected workload; choose representative risk cases such as wider filters, longer history, sparse matches, or foreground requests during background work.
3. Identify avoidable repeated reads, unnecessary fields or materialization before pagination, per-item I/O, and blocking work on shared request paths. A full scan or aggregation is not inherently a defect; establish whether the required result needs it and whether the cost matters at the relevant scale.

## Verify and retain evidence

- Choose the smallest check that can resolve the identified risk. Static proof can establish a local defect; use runtime evidence when the conclusion depends on query plans, scale, scheduling, or contention.
- For database-cost claims, use the target database engine in an authorized environment and inspect relevant plans, rows, or timings. Small fixtures or another engine can verify results without establishing production query cost. For page-request changes, inspect relevant request counts and timing; for concurrency changes, check whether slow work stalls unrelated requests.
- When comparing against a baseline, control data, parameters, indexes, and environment except for the change under test. Verify the required results and distinguish cold starts from cache hits and database time from end-to-end latency. For new behavior without a baseline, use project requirements and explicit acceptance conditions.
- Prefer project performance limits. Where none exist, judge measured cost against the required behavior and workload; do not invent a universal latency limit or growth multiplier. Type/build success alone does not establish performance.
- Reuse current evidence. In the existing task record, briefly retain affected entry points, scale and conditions, results, and remaining gaps. Preserve focused regression coverage where a demonstrated failure could recur, targeting meaningful behavior such as repeated I/O or blocking rather than noisy timing alone.
- For heavy verification, follow [resource-aware execution](resource-aware-execution.md) and project authorization boundaries. If required verification cannot run, disclose the gap rather than claiming it passed.

Preserve required data, ordering, history coverage, permissions, and consistency while optimizing. When changing caches, check invalidation and isolation as part of correctness.

## Decide what to handle now

| Evidence and scope | Action |
| :--- | :--- |
| The current change introduces or directly affects a confirmed issue that can be resolved within the authorized scope. | Prevent or fix it during implementation and verify the affected behavior. |
| The remedy needs a scope expansion, such as broader restructuring, a migration, changed business rules, or added resources. | Explain affected entry points, trigger scale, evidence, and the recommended tradeoff; obtain the necessary decision while continuing independent work. |
| A pre-existing issue is unchanged, does not block current acceptance, and is not worsened by this change. | Briefly report its concrete impact and a follow-up recommendation; do not turn the task into a general optimization or block delivery on it alone. |
| Evidence shows a current acceptance violation or a critical flow being blocked. | Treat it as unresolved current work. Surface missing verification or scope decisions before claiming readiness. |
| The concern is speculative or lacks decisive evidence. | Mark it unverified and identify the smallest confirming check; do not report it as a confirmed defect. |
