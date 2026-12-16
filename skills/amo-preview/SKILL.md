---
name: amo-preview
description: Build or revise UI proposal previews as rendered effect images, clean or annotated interactive HTML, or both, reusing the product's existing interface language. Use across web, mobile, and admin interfaces before implementation, not for illustrations, production code, or UX audits.
metadata:
  version: '0.12.0'
---

# Amo Preview

Make a discussed UI change visually assessable in the requested format, using the product's existing interface language. Interactive previews also demonstrate how to reach and operate the change.

## Use When

- The user wants effect images of a proposed UI change, or a clickable preview to find its entry and try key interactions before implementation.
- A delivery workflow needs a concrete preview for a UI decision.
- The user asks to revise an existing proposal preview.

## Do Not Use

- The primary task is to establish missing business design (`amo-design`).
- The user requests a generated illustration, production page implementation (`amo-implement`), or an audit of an existing experience.

## Delivery Mode

| Request | Deliverable |
| :--- | :--- |
| Effect images or static-only preview | Rendered screenshots of the proposed UI; no interactive HTML delivery required |
| Clickable preview, or UI preview with no specified format | Interactive HTML in the selected presentation, with representative screenshots |
| Both | Interactive HTML and screenshots captured from that same preview and state |

## Optional workbench

Keep previews standalone by default, including large redesigns and interactive HTML. Use `amo-workbench` only when the user explicitly chooses it for this design task or the same task has an active choice in the conversation or its own task record. A project name, installed skill, open tab or existing prototype alone never opts in. Respect one-off requests and opt-outs. Without a match, skip workbench discovery, registration and startup.

For an opted-in task, read the installed `amo-workbench` skill before editing. Let it identify the task, inspect the base revision and manage versions. Build and verify one prototype under the normal preview contract. Register the first build or publish the changed build once, then verify and link the exact workbench version. Reuse its snapshots as version backups. Viewing, comparing or requesting only an image of an existing state creates no revision. If the tool is unavailable, preserve the standalone output and disclose the missing workbench step.

## HTML Presentation

Select presentation independently of delivery mode. An explicit user preference for clean or annotated HTML takes precedence over these defaults:

| Scope without an explicit presentation choice | Default |
| :--- | :--- |
| Entirely new pages or an overall redesign | Clean HTML |
| Localized changes to an existing interface | Annotated HTML to locate and compare changes |
| Mixed existing and new surfaces | Mark useful existing entrances and localized changes; keep entirely new pages clean |

Do not generate separate clean and annotated deliverables unless requested. Follow the contract's presentation rules for the selected surfaces.

## Workflow

1. Read the discussed approach, settled decisions, project instructions, applicable project UI skills, and any existing preview. Select the delivery mode and, for HTML, the presentation; read [preview-contract.md](references/preview-contract.md). Read [screenshot-framing.md](references/screenshot-framing.md) for delivered screenshots; for effect images, also read [rendered-images.md](references/rendered-images.md).
2. Inspect the relevant running interface under the correct project and identity using available browser, device, or runtime tools. Use design files and code as supporting evidence. If inspection is unavailable, report the gap and use supplied references only as permitted by the task and project rules; do not claim an uninspected style match.
3. Establish the per-surface changes and target states under the contract's fidelity rules; for HTML, retain the product navigation and entry paths relevant to the proposal. Resolve material business uncertainty with the user. For revisions involving layout, structure, or open-ended design adjustments, present a concrete change plan (affected areas, expected outcome, and tradeoffs) and wait for user approval before editing the preview; apply directly only for unambiguous minor tweaks or when the user asks to apply immediately.
4. Build or update the requested preview. For localized image-only previews, prefer temporary DOM/CSS changes in a dedicated page of the existing interface. Use isolated local HTML for new surfaces, connected flows, or changes that cannot be reliably represented in that page; once an interactive HTML preview exists, update its source and rebuild the same entry instead of maintaining a separate image-only branch. Follow the interactive contract when HTML is a deliverable.
5. Compare the rendered result with its baseline at the intended viewports and states. Inspect the actual image files; for interactive HTML, also exercise the represented navigation, relevant states, and applicable review/reset controls. Verify the selected presentation and record unavailable checks as gaps.
6. Present the images or clickable entry with a short viewing/operation guide. Keep interactive revisions on one stable preview entry with retained source and versioned backups, and capture accompanying screenshots from that same built version.

## Key Rules

- Implement only the agreed preview scope. Keep it separate from production source changes, releases, and business writes; preview requests do not authorize those operations.
- Use the selected mode's data and interaction rules: existing-page captures may use task-authorized read-only content; interactive demonstrations use synthetic data and local state under the contract.
- Keep product content in the product UI and review guidance outside it. Use the image reference or interactive contract for marking rather than adding implementation commentary to business screens.
- Distinguish live baseline captures, proposed renders, and implemented-page acceptance screenshots; claim only the style and behavior actually verified.

## Output

Lead with the requested images or clickable entry and a short viewing/operation guide in the user's language. Answer small revision follow-ups directly without repeating full reports; for a complete preview deliverable, use the compact summary below:

```text
🖼️ [amo-preview] <Images or preview entry, with a short viewing/operation guide>
Coverage & changes:
Verification & gaps:
```
