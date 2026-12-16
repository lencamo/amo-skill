---
name: amo-workbench
description: Use only for explicit requests to use the Amo design workbench (工作台), or to continue the same design task after explicit opt-in. Open prototypes, manage revisions and annotations, compare versions, or hand off approved designs. Skip ordinary UI previews, standalone HTML, and unrelated tasks.
metadata:
  version: '0.2.0'
---

# Amo Workbench

Use the bundled launcher from this skill directory with Node.js 20 or later. Read [the operation contract](references/workbench-contract.md) before using it. No source checkout or package installation is required.

## Activation

- Follow the latest explicit instruction. Accept natural language such as “这次改版用工作台” or “把这个原型放到工作台”. Discussion about the tool, application size and matching project names do not enable it. Check this before running any launcher command.
- Continue only the same design task with evidence of that choice from the conversation or its task note. After successful setup, record `amo-workbench: <task-id> | <relative-task-dir>` in the existing external task note, relative to the note. If none exists, use `preview.md` in the task directory. Match the ID to that directory's `workbench.json` before writing. Never infer consent from the registry, a manifest alone or another task in the same project.
- A one-time operation does not change the saved choice. A one-turn bypass preserves it. On explicit ongoing opt-out, mark the task entry `amo-workbench: off` and preserve all history and approvals. A new task starts standalone.
- Keep prototype design and verification in `amo-preview`. For workbench operations follow the contract below. For implementation hand off the approved evidence only. Design approval alone does not authorize coding.

## Scope

- Use for local workbench tasks and version handoff. Follow the user's requested operation only.
- Keep design assets in the project's trusted external task directory. Keep service state and Orca bindings local. Never edit the bundled runtime, synchronize devices, send a message, or change production code as part of a preview operation.

## Workflow

1. After activation, run `node scripts/launcher.mjs list`. Identify the task by project, title and directory. Resolve ambiguous matches before editing. For an existing task, use `open --task <id>` and open the returned URL with the preferred browser. Verify the intended page, version and surface.
2. Register a new task only for a new prototype. Preserve the source, stable HTML entry, page list, design document and earlier versions in the external task directory.
3. Before revising, run `inspect --task <id>`. Retain its revision, review relevant annotations and check for sync conflicts. Publish the verified standalone HTML with that same revision. On conflict, preserve local work, inspect both changes and reconcile before retrying. Never silently refresh a stale write token.
4. Freeze only a specific version explicitly approved for the whole task. For a single page, pin the task ID, surface, page ID, route, state, version, relative HTML path and agreed interactions in the task note. Leave other pages editable. Verify the confirmation files and identify any missing design or source references.

## Output

For a complete standalone handoff use `🗂️ [amo-workbench]` inline. Skip it in follow-ups or when another skill owns the deliverable. Give the reachable task link, version, page and relevant result or verification gap. For confirmation include the handoff directory. Distinguish a local preview from an implemented product or a device sync.
