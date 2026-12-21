# amo-skill

English | [中文](./README.zh-CN.md)

Amo skills for engineering work: design, preview, implementation, review, delivery, and writing, used as needed.

## Skills

| Skill | Responsibility |
| :--- | :--- |
| [`amo-design`](skills/amo-design/SKILL.md) | Pre-coding feature or behavior design, bug root-cause diagnosis, structural refactoring, proposal pressure-testing, implementation breakdown, and external research |
| [`amo-preview`](skills/amo-preview/SKILL.md) | Preview UI changes as rendered effect images, clean or annotated interactive HTML, or both, reusing the inspected product appearance by default |
| [`amo-workbench`](skills/amo-workbench/SKILL.md) | Explore mini program and H5 designs, track decisions, review states and manage local prototype versions and approvals on request |
| [`amo-implement`](skills/amo-implement/SKILL.md) | Implement defined changes and verify results, balancing code efficiency, concision, readability, and maintainability |
| [`amo-review`](skills/amo-review/SKILL.md) | Read-only risk-proportionate static correctness review and review-feedback verification |
| [`amo-deliver`](skills/amo-deliver/SKILL.md) | Coordinate lightweight or staged delivery, risk-gated independent review, focused repair rechecks, and closeout |
| [`amo-draft`](skills/amo-draft/SKILL.md) | Write focused documentation and copy free of conversation or process noise |

## Workflow

```text
You describe the requirement
  ├─ Clear / bounded edit ──────────────────────► amo-implement
  └─ Needs diagnosis, design, or challenge ─────► amo-design (+ optional amo-preview)
                                                       ↓ (approved)
                                                  amo-implement (code + focused verification)
                                                       ↓
                                                  amo-deliver (risk-gated amo-review + closeout)
```

The agent selects skills as needed; users do not need to invoke each one, and simple tasks combine stages without unnecessary ceremony. Conversational follow-ups and small adjustments answer directly; structured summaries are reserved for complete proposals, reviews, and branch closeouts.

During delivery, `amo-deliver` selects review depth by risk: pure presentation changes reuse self-checks and page verification; small `<30`-line bounded follow-up tweaks on an already-reviewed branch close via targeted lead-implementation-session verification; initial branch closeouts and changes touching storage writes, migrations, concurrency, permissions, money, or shared contracts use one fresh read-only `amo-review` session. Commit, push, merge, and deployment each follow explicit authorization.

When the user/project enables [Orca workspace coordination](skills/amo-deliver/SKILL.md#orca-workspace-coordination-opt-in), the persistent main workspace discusses and dispatches work, while task-worktree execution sessions implement, verify and return results. Follow-ups reuse the task assignment; cleanup checks received results and durable recovery records. Other environments retain the workflow above without an Orca dependency.

Workbench use is opt-in and continues only for that design task. Images, standalone HTML and new tasks in the same project keep their lightweight workflow. Implementation reads approved version files directly.

See [RESOLVER](skills/RESOLVER.md) for routing rules.

## License

[MIT](./LICENSE)

## References

- [PStack](https://github.com/cursor/plugins/tree/main/pstack)
- [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills)
- [tw93/Waza](https://github.com/tw93/Waza)
- [antislop-code](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md)
- [Claude Prompting Best Practices: Overeagerness](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices#overeagerness)
- [Ponytail Review](https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-review/SKILL.md)
- [Open Code Review Delegate](https://github.com/alibaba/open-code-review/blob/main/skills/open-code-review-delegate/SKILL.md)
