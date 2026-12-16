# AGENTS.md

English | [中文](./docs/AGENTS.zh-CN.md)

This file defines how skills in this repository should be maintained. It does not define the behavior of any specific skill.

## Repository Positioning

This is an agent skill collection repository, not a CLI or runtime project.

Goals:

- clear trigger conditions
- simple structure
- low maintenance cost
- real, non-speculative behavior

## Directory Conventions

```text
skills/<skill-name>/SKILL.md
skills/<skill-name>/docs/SKILL.zh-CN.md
skills/<skill-name>/references/
README.md
README.zh-CN.md
marketplace.json
AGENTS.md
docs/AGENTS.zh-CN.md
```

Rules:

1. Each skill lives in `skills/<skill-name>/`.
2. Directory names use `kebab-case`.
3. Each skill must include `SKILL.md`.
4. `docs/SKILL.zh-CN.md` is an optional faithful Chinese translation for human readers, not an executable skill file.
5. Add `references/` only when supporting material is actually needed.

## Skill Design

- A new skill should at minimum cover: when to use it, when not to use it, workflow, key rules, and output.
- Section names do not have to be identical, but these pieces of information should be easy to find.
- A skill should solve one clear problem and avoid becoming too broad.
- `description` should be trigger-oriented, not vague.
- Keep the main instructions short and move details into `references/` when appropriate.
- If execution depends on a reference file, `SKILL.md` should explicitly say to read it first.
- Give shared rules one authoritative home according to responsibility; reference them from other skills or supporting files, adding only stage-specific checks.
- Resolve other skills by name and their resources from the discovered location. Keep runtime relative paths inside each skill; repository documentation may link across skills.
- Keep executable skill behavior in `SKILL.md`. Chinese docs under `docs/SKILL.zh-CN.md` are for readers and should faithfully translate the corresponding `SKILL.md` without becoming a second source of truth.

## Wording Rules

1. Rules are binding imperatives; a template block alone is not an instruction.
2. State a permission only when its absence changes behavior.
3. State each constraint once; never restate what another rule implies.
4. Omit what the context already implies.

## Output Skeleton

1. Lead with the direct conclusion or answer in the user's language.
2. Reserve inline markers and structured output blocks for complete standalone milestones (proposals, reviews, or branch closeouts), omitting inapplicable fields; answer conversational follow-ups, clarifications, and small agile tweaks directly without boilerplate headers.
3. Keep shared output expectations consistent across all skills in the suite.

## Skill Maintenance

1. Do not change skill behavior unless the task explicitly requires it.
2. Read affected skills and references before adding instructions. Prefer editing or consolidating existing rules over appending content for completeness.
3. Do not rewrite existing skills only to force template consistency. Exception: shared contract wording (markers, skeleton sentence) stays uniform across skills.
4. Keep trigger conditions and output expectations stable.
5. Generalize demonstrated problems into reusable decision criteria. Keep project-specific solutions in project guidance; preserve valid exceptions instead of turning one example into a blanket rule.
6. Validate affected skills, links/anchors, standalone-package references and bilingual parity. When local installation sync is authorized, validate first, then sync and verify parity.

## Versioning

1. For skill instruction changes, bump the affected skill: patch for wording or fixes, minor for new rules or behavior.
2. Keep versions in sync across `SKILL.md`, `docs/SKILL.zh-CN.md`, and `marketplace.json`.

## Commit Messages

- Include a body in every commit message using `-` bullets under `English:` and `中文：`, with equivalent content in both languages. Keep headings and bullets contiguous within each language section, with exactly one blank line between the English and Chinese sections.
- Describe the purpose and key behavior changes. For rule or workflow changes, group bullets under `Before:` / `After:` in the English section and `调整前：` / `调整后：` in the Chinese section, explaining the behavioral difference and reason; omit discussion history and file-only inventories.
- Scale the body to the change: simple comparisons can use one point per group; larger changes should group points by main intent. Include version or validation details only when useful; no table is required.

## Repository Sync

Update repository-level docs when any of the following happens:

- a skill is added
- a skill is removed
- a skill is renamed
- a skill's public positioning or description changes

Files to update:

- `README.md`
- `README.zh-CN.md`
- `marketplace.json`
- `docs/AGENTS.zh-CN.md` when `AGENTS.md` itself changes
