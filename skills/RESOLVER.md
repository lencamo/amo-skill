# Amo Workflow Resolver

English | [中文](./RESOLVER.zh-CN.md)

This file exists only for `amo-*` workflow routing. Runtime triggers remain each `skills/amo-*/SKILL.md` frontmatter `description`.

## Shared Output Markers (Complete Milestones Only)

Use inline markers only on complete standalone deliverables; omit markers and boilerplate templates on conversational follow-ups, quick clarifications, and small agile tweaks:

| Skill | Marker | Core Scope |
| :---- | :----- | :--------- |
| `amo-design` | `🧩 [amo-design]` | Pre-coding feature/change design, bug root-cause diagnosis, boundary refactors, proposal pressure-testing ("is this best?"), implementation detail expansion, and external research |
| `amo-preview` | `🖼️ [amo-preview]` | Rendered UI effect images, clean or annotated interactive HTML, or both |
| `amo-workbench` | `🗂️ [amo-workbench]` | Explore mini program and H5 designs, track decisions, review states and manage local prototype versions and approvals on request |
| `amo-implement` | `🔨 [amo-implement]` | Implementing settled proposals or bounded edits with stateful/UI verification |
| `amo-review` | `🔍 [amo-review]` | Read-only risk-proportionate functional review and review-feedback verification |
| `amo-deliver` | `📦 [amo-deliver]` | Lightweight/staged delivery coordination, risk-gated independent closeout review, repair convergence, and release handoff |
| `amo-draft` | `📝 [amo-draft]` | Clean target-focused copy and documentation free of chat/process pollution |

## Primary Routing

Answer factual follow-ups and local clarifications directly. In enabled Orca workspace coordination mode, route main-workspace implementation through `amo-deliver`; execute or resume in the task worktree. Otherwise select by task:

1. **Need a plan, root-cause diagnosis, second-pass challenge, implementation breakdown, or external implementation research before coding** → `amo-design` (selects one Best Standard: `Target-state`, `Constraint`, `Evolutionary`, or `Lowest-risk`).
2. **Need UI effect images, a clickable HTML preview, or both before building production pages** → `amo-preview` (honors the requested format; unspecified previews default to interactive HTML).
   - Explicit workbench operations or continuation of the same opted-in design task → `amo-workbench`. Use `amo-preview` for prototype design. Workbench use is opt-in and continues only for that design task. Images, standalone HTML and new tasks in the same project keep their lightweight workflow. Implementation reads approved version files directly.
3. **Ready to implement a defined change, or preview and control the WeChat DevTools simulator** → `amo-implement` (direct small edits go straight here without `amo-design`).
4. **Standalone read-only correctness check on a diff/branch, or verifying whether existing review comments are valid** → `amo-review`.
5. **Coordinating multi-step delivery, resuming an active branch, or closing out finished work for acceptance/push** → `amo-deliver` (delegates `amo-review` to an independent session for initial branch closeouts or high-risk storage/concurrency/auth/contract changes; small `<30`-line follow-up tweaks close via lead-implementation-session targeted verification).
6. **Writing or cleaning page copy, specs, release notes, or docs** → `amo-draft`.
