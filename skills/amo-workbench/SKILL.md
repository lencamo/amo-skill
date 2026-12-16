---
name: amo-workbench
description: Operate the local Amo design workbench when asked to open or resume a task, register an interactive HTML prototype, inspect annotations, publish a revision, compare versions, or freeze an approved design. Use for workbench operations, not generic UI design, production coding, or deployment.
metadata:
  version: '0.1.0'
---

# Amo Workbench

Use the bundled launcher from this skill directory with Node.js 20 or later. Read [the operation contract](references/workbench-contract.md) before using it. No source checkout or package installation is required.

## Scope

- Use for local workbench tasks and version handoff. Follow the user's requested operation only.
- Keep design assets in the project's trusted external task directory. Keep service state and Orca bindings local. Never edit the bundled runtime, synchronize devices, send a message, or change production code as part of a preview operation.

## Workflow

1. Run `node scripts/launcher.mjs list`. Identify the task by project, title and directory. Resolve ambiguous matches before editing. For an existing task, use `open --task <id>` and open the returned URL with the preferred browser. Verify the intended page, version and surface.
2. Register a new task only for a new prototype. Preserve the source, stable HTML entry, page list, design document and earlier versions in the external task directory.
3. Before revising, run `inspect --task <id>`. Retain its revision, review relevant annotations and check for sync conflicts. Publish the verified standalone HTML with that same revision. On conflict, preserve local work, inspect both changes and reconcile before retrying. Never silently refresh a stale write token.
4. Freeze only a specific version explicitly approved for the whole task. For a single page, record the approved page and version in the existing task notes. Leave other pages editable. Verify the confirmation files and identify any missing design or source references.

## Output

Give the reachable task link, version, page and relevant result or verification gap. For confirmation include the handoff directory. Distinguish a local preview from an implemented product or a device sync.
