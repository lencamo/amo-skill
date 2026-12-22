---
name: amo-workbench
description: Use only for explicit requests to use the Amo design workbench (工作台), or to continue the same design task after explicit opt-in. Explore mini program and H5 designs, resume decisions, review states, manage prototypes and hand off approvals. Skip ordinary UI previews, standalone HTML, and unrelated tasks.
metadata:
  version: '0.6.0'
---

# Amo Workbench

## Activation

- Use only on explicit request or for the same opted-in task, evidenced by the conversation or its task note. A matching project, registry entry or manifest alone is insufficient. Follow the latest instruction.
- For ongoing use, after setup verify the manifest ID and save `amo-workbench: <id> | <relative-task-dir>` in the external task note (fallback `preview.md`). Resolve the directory relative to the note. One-off use or bypass leaves this choice unchanged. On ongoing opt-out set `amo-workbench: off` and retain history.
- Keep trusted prototypes in the external task directory. Keep service and Orca state local. Never edit the runtime, synchronize devices, send messages or change production code as part of previewing.

## Workflow

Use `node scripts/launcher.mjs` from this skill with Node 20+. Append the commands below.

1. Run `list --view brief` and match project, title and directory. Resolve ambiguity before editing. For existing tasks run `open --task <id>` and verify the version, page and surface in the preferred browser. For viewing, comparison or screenshots, stop there without writing task files.
2. For design work read [design workflow](references/design-workflow.md). Use `amo-preview` to build and verify the prototype. When extending states or reusable UI, maintain [state and component references](references/components.md) with the page list. Read [visual exploration](references/visual-exploration.md) for alternatives and combination previews and [design review](references/design-review.md) for multi-page or full reviews.
3. Before registration, recording, publishing or approval read [operations](references/workbench-contract.md). Hand off only explicitly approved evidence to `amo-implement` when implementation is requested.

## Output

For a standalone handoff use `🗂️ [amo-workbench]` inline. Omit it in follow-ups or when another skill owns delivery. Give the accessible link, version, page, outcome and gaps. Include the handoff location for approvals.
