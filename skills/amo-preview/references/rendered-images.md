# Rendered UI Effect Images

Use this workflow when the user asks to see a proposed UI as images. Follow the shared baseline and fidelity requirements in [preview-contract.md](preview-contract.md).

## Choose the Rendering Source

- For a localized change to an available existing screen, reuse that screen's real layout, typography, components, and permitted assets. Open a dedicated temporary page in the correct project context and apply scoped DOM/CSS changes there; leave production source files untouched.
- For a new surface, connected states, or changes that the application's rerenders would repeatedly overwrite, use isolated local HTML based on the inspected interface or agreed reference. Image-only delivery does not require exposing a clickable artifact or implementing unrelated navigation.
- Capture image-only previews from rendered UI under [Component Reuse](preview-contract.md#component-reuse). If the application cannot run, use an isolated render; report unavailable rendering or fidelity checks.
- When HTML and images are both requested, capture the images from that HTML's represented states. Do not maintain a separate mockup that can drift from the clickable result.
- Use the project's browser/device tooling and artifact-location conventions. Do not impose a particular browser, viewport, framework, or business example on other projects.

## Data and Temporary Changes

- Existing-page captures may retain task-authorized, non-sensitive read-only content. Replace or redact private data before export; keep credentials out of screenshots and saved preview sources.
- Added or changed behavior is simulated locally. Do not activate live business writes to obtain a preview state; move that demonstration into isolated HTML when needed. Standalone HTML follows the interactive contract's synthetic-data and service-isolation rules.
- Keep a replayable DOM/CSS patch or preview source with the baseline context. Apply it after the page is ready and reapply it after navigation or rerendering when necessary; a patch disappearing must not silently become the delivered proposal.

## Capture and Inspect

1. Identify the baseline screen, requested changes, and states to show. Retain a representative baseline capture at a comparable viewport; note the source/version sufficiently to reproduce it.
2. Set and verify the effective viewport for each requested surface. Honor the product's actual responsive behavior rather than shrinking a desktop screenshot to imitate mobile.
3. Wait for representative data, fonts, and layout to settle using observable readiness. Capture and inspect the intended state under [screenshot-framing.md](screenshot-framing.md), including text accuracy, alignment, overflow, occlusion, and missing changes.
4. Compare affected and retained areas against the baseline. Use a full-screen view or a clearly identified detail crop with enough context to locate the change. Repair unexplained differences before delivery; report unavailable fidelity checks.

## Delivery and Revision

- Provide clean effect images by default. Add change annotations or a before/after comparison when requested or useful for locating a moved/removed element; do not require an interactive marking toggle for a static image.
- Keep review labels outside the product canvas. Identify the represented surface and state, such as mobile, desktop, expanded, or selected, and distinguish proposal images from live baseline or implemented-page captures.
- Retain the reproducible source and versioned output under the project's approved artifact location. Revise the same proposal while preserving previously agreed, unaffected behavior.
- Close only owned temporary pages after export, preserving user pages and project workspaces according to their lifecycle rules. A temporary browser render is not a persistent preview entry.
- A screenshot establishes appearance only. Do not report simulated controls, a captured dropdown, or other unexercised behavior as functional acceptance.
