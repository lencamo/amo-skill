# UI Proposal Preview Contract

All preview modes must make the proposed change visually assessable. Interactive HTML must also let the user answer: where do I enter and how do I operate it? Apply these goals to the actual web, mobile, admin, page, component, or dialog scenario. Effect-image details are in [rendered-images.md](rendered-images.md).

## Baseline Evidence

For authorized workbench exploration, apply style and component matching outside the approved changes. Stable entry and revision rules apply to the main prototype.

Before choosing visual values, inspect the relevant existing screens and retain their entry points, project/identity context, and representative screenshots. Identify navigation, content width, component shape, colors, typography, spacing, and important interaction patterns. Match the project's actual theme; a previous preview's host-dependent light/dark appearance is not a universal palette.

Distinguish inspected product behavior from design references and proposed changes. If there is no existing screen, use the agreed design reference and label the new surface accordingly. Never present a screenshot of an earlier prototype as the original live system.

## Component Reuse

- For previews expected to match an existing product, identify the relevant control families and their actual sources before building: for example, search, filters, actions, tabs, and pagination. Record the source and whether it is reused, adapted, or newly proposed in working notes; reading a file alone is not reuse.
- Prefer rendering existing components with their required theme, icons, and styles. When direct use is impractical, reuse the relevant markup and styles in an isolated preview, preserving control structure and states. Do not replace a mature control with a newly styled equivalent merely because the page is new, or because its implementation is page-local rather than a shared component.
- Reuse a source page's controls independently of its overall layout.
- When product fidelity is required, do not substitute hand-drawn or image-generated replicas for rendered business controls. Image tools may still supply appropriate artwork, annotate, or crop a render. Explicit requests for wireframes or visual exploration may use other methods, but label those outputs accordingly rather than claiming component reuse.

## Change Scope and Fidelity

- Before building, locate the installed `amo-design` skill and read its “UI Design Decisions” rules, then briefly identify retained elements and additions, adjustments, replacements, merges, or removals on each represented surface. Tie changes to the user's requirements or established proposal; keep this in working notes or an existing task record.
- Preserve the inspected layout, navigation, content, controls, terminology, initial states, and shared business contexts outside those changes. Implement replacements, merges, and removals already supported by the requirements or proposal without asking again; resolve material business decisions or scope expansion before presenting them as settled.
- For interactive HTML, use synthetic data covering the relevant existing contexts, such as platforms or account sources, as well as the new one. A reduced sample dataset must not narrow the represented screen's capabilities.

## Interactive Navigation

- Preserve the product navigation and entrances needed for the represented workflow. For a change reached through an existing workflow, a deep link, isolated final dialog, or preview-only page switcher cannot replace the relevant menus, buttons, intermediate screens, and dialogs.
- For an entirely new surface, start at the agreed page or product entrance; do not invent an existing-system route merely to host preview guidance.

## HTML Presentation

- Apply the clean/annotated selection from `SKILL.md` per represented surface.
- Clean HTML contains product UI and demonstrated local interactions only. Do not inject change outlines, entry annotations, review sidebars, preview-only toolbars, marking toggles, or preview-only reset buttons. Preserve normal product controls, including product reset actions. Put viewing instructions, sample-data notices, simulated scope, and limitations in the accompanying reply.
- The marking and review-frame rules below apply only to surfaces selected for annotation.

## Annotated Surfaces

- Mark both necessary entrances and actual additions or adjustments on annotated surfaces with rounded orange dashed outlines. Mark an entrance even when the original control is unchanged. Distinguish their purposes with short preview annotations or a legend: "entry to view the change" versus "changed area"; an entry mark does not claim that its control was modified.
- Show the relevant next entrance on each step and the actual changes when reached. Scope marks to the current route and visible state, including dialogs, rather than highlighting unrelated controls. For a moved or removed element, show its original location or a labeled before/after view so the change remains locatable.
- Enable these marks by default and provide one toggle to hide them. Use an overlay or equivalent treatment that preserves the product's layout, component appearance, focus, and click targets; keep outlines rounded and orange in every represented viewport.

## Interactive HTML Artifact

- When HTML is the selected deliverable, include the screens, components, dialogs, and viewport appropriate to the actual platform and decision. Do not require an admin shell, fixed page set, or sample business domain. Generate enough coherent content and visual detail to judge the result; a sparse interaction test harness is insufficient.
- When the target product already has a UI framework and reusable components, prefer building the preview in an isolated source directory that renders those real components with local sample data and bundles into a self-contained, directly openable HTML entry; keep simple pages without reusable components as plain HTML/CSS/JS. Retain the source directory for future revisions rather than hand-editing compiled output, scope CSS and DOM queries to the preview, follow the host renderer's packaging rules when embedding, and provide the artifact's actual open/run entry.
- Use a coherent synthetic scenario. Derive dependent totals, labels, and states from local data. Reflect a demonstrated save or state change in the other represented pages; allow returning to the starting scenario, using reload/reopen for clean HTML when sufficient. Identify which controls are demonstrable and which are out of scope.
- Keep the original presentation and state of controls whose behavior is not simulated. Explain that limit in the reply for clean HTML or in the review frame for annotated HTML, without performing a live action. Lack of simulation is not a reason to omit a control or arbitrarily disable it.
- Make labels, buttons, dialogs, and forms usable with keyboard focus and visible validation. In a sandbox that blocks form submissions, use explicit local action handlers with validation and keyboard support. Demonstrate the applicable empty, disabled, confirmation, success, or failure states that affect the proposed decision rather than implementing unrelated navigation.
- Keep credentials, real customer data, and service calls out of the artifact. Sample actions must remain local, including form submission and upload controls. Use already permitted non-sensitive assets; obtaining new remote assets still follows the task's authorization.

## Annotated Review Frame

For annotated previews, place the short scenario/sample-data notice, route guide, marking controls, and reset in the surrounding preview frame. Add page switching only when useful for reviewing multiple surfaces. Keep normal product copy inside the canvas and render guidance labels as review annotations rather than production content. In a mixed preview, keep this review frame off pages selected for clean presentation.

## Presentation and Revisions

Honor the selected mode: present effect images directly; for HTML, provide the clickable entry plus representative screenshots. Prefer in-conversation presentation when supported; otherwise provide usable image links or a working local entry and identify the presentation limitation. Images alone do not satisfy a requested interactive deliverable. If runtime viewing is unavailable, identify that verification gap instead of claiming the artifact was exercised.

Once an interactive HTML preview exists, treat its isolated source directory and one stable preview entry under the project's approved preview location (for example, `src/`, `current.html`, and versioned backups such as `versions/v1.html`, `versions/v2.html`) as the single source of truth. Update the source, rebuild the stable entry while preserving unaffected agreed behavior, and capture any updated screenshots from that built version so images and HTML never drift. Keep before/after screenshots tied to their actual artifact versions, and clearly separate live-system captures from preview captures.

For multi-round work, keep a concise record of the latest confirmed decisions and their artifact version in the existing task record, not a transcript or a separate checklist per revision. Consult it before changing the preview. When the user approves a version for implementation, pin the confirmed version, standalone HTML path, retained source directory, and settled interaction decisions in that task record so downstream implementation works directly from the confirmed artifact.

## Verification

For both images and HTML, review information, operations, and copy against the installed `amo-design` skill's “UI Design Decisions” rules before delivery; resolve unnecessary elements within the agreed scope.

Compare each represented existing surface with its baseline at a comparable viewport and state. Reconcile omissions, moves, renames, replacements, merges, and state changes with the scoped changes, including content revealed by scrolling or expansion where relevant. Correct unexplained differences; a working new interaction path does not establish fidelity. If the baseline cannot be inspected, report fidelity as unverified.

For reused or adapted control families, compare the rendered structure, dimensions, text alignment, icon placement, spacing, and relevant states against the selected source. Check narrow-screen behavior where represented. Matching colors alone does not establish fidelity. Newly proposed controls and deliberate differences need a task-related reason; keep this comparison in working notes and summarize material gaps in the delivery.

For interactive HTML, walk a representative entry → action → result → return path, checking discoverability, the expected local outcome, and preserved context on return. Exercise only the empty, failure, and long-content states affected by the change. On annotated surfaces, verify mark purpose, shape, color, visibility, and unobstructed clicks. On clean surfaces, verify that the delivered file opens without annotations or preview-only chrome and retains the intended product controls and interactions.

For interactive HTML, check the rendered layout at the intended review size and exercise the applicable edited values, confirmation/cancellation branches, state propagation, provided marking controls, and return to the starting scenario. Check that the artifact's runtime is not sending business requests, form submissions, or navigation to production.

Claim behavioral verification only for interactions actually exercised; this does not replace the baseline comparison for missing or altered elements. Report the inspected baseline, exercised paths, synthetic behavior, and missing coverage accurately. A proposal preview supports a design decision; runtime UI and business acceptance remain later delivery stages.
