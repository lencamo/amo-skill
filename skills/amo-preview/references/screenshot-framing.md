# Screenshot Framing and Delivery

Read this reference when producing UI proposal or implementation screenshots. It governs framing and image scope; the calling skill still determines data, interaction, authorization, and verification boundaries.

## Scope Before Dimensions

Choose the functional area, state, and information each image must show before choosing its dimensions. Completeness means covering that declared task scope with enough context to understand it. Explicit requests for a whole-page record, complete data, fixed dimensions, or a specified device take precedence.

Use the project's browser/device tooling and artifact conventions. Set width for the intended device and actual responsive layout, keeping comparable images at comparable viewports. Derive crop bounds from rendered elements with modest padding; preserve legible text and natural proportions.

## Choose the Frame

| Surface | Keep in view | Where to stop or split |
| :--- | :--- | :--- |
| Page overview, list, or ranking | Relevant title, summary, filters, column headings, and representative whole rows or cards | Stop at a natural row/card boundary once repeated content adds no useful context. Cover requested lower sections separately; sampling never substitutes for explicitly requested complete records. |
| Dialog, form, or expanded menu | Identifying title or trigger, relevant fields/options, and actions needed to understand the state | Retain the full functional group when readable; split long or internally scrolling content at section boundaries with enough shared context to identify the relationship. |
| Long page with distinct sections | An overview when needed for orientation, plus the sections required by the task | Use named module/state captures when a single image would make text too small at the intended viewing size. Do not force one image per module when a compact image already covers the scope. |
| Local change or defect detail | The changed area and enough surrounding context to locate and interpret it | Use a detail crop when sufficient; add overview context only when the location or relation would otherwise be unclear. |

Do not keep increasing viewport height or shrink a whole-page image merely to fit everything into one file. A modest height adjustment is useful only while it preserves the intended layout. Viewport-relative sizing, sticky elements, dialogs, and lazy loading may change when height changes; keep a realistic viewport and scroll the actual container for those surfaces. A document crop does not reveal unloaded content or the hidden portion of an internally scrolling panel.

## Inspect and Deliver

- Wait for the intended data, fonts, images, and layout using observable readiness under the calling skill's rules. Do not present loading or failed content as a completed populated state.
- Inspect the saved image itself at a readable scale. Check titles, actions, whole row/card edges, chart axes/legends, expanded controls, and requested sections for clipping, obstruction, or omission. Reframe or recapture when needed.
- Name split images by module/state or sequence. Identify crops, samples, and missing coverage when their scope could be mistaken for the entire page; do not claim full coverage from an overview alone.
- For before/after or proposal/implementation comparisons, retain comparable framing, viewport, and state. Reuse existing images while the represented version and state remain current; supplement only missing coverage. Screenshots establish visible appearance and state, not unexercised behavior.
