---
name: amo-draft
description: Use when writing or editing page copy, requirement notes, implementation docs, version/release notes, or project documentation, especially when reference material, chat history, or debugging process could pollute the target artifact.
metadata:
  version: '0.3.0'
---

# Amo Draft

Write clean, target-focused content by separating target facts from conversation and process noise before drafting.

## Shared Output Marker

Prefix standalone content deliverables inline with `📝 [amo-draft]`. Omit the marker when writing directly to an explicitly requested file path and reporting completion briefly.

## Use When

- Writing or editing UI/website copy, requirement specs, implementation docs, release notes, or project documentation.
- Reference projects, style examples, chat history, or debugging traces risk leaking into the final text.

## Do Not Use

- Solution design, root-cause analysis, or proposal pressure-testing (`amo-design`).
- Reviewing implemented code or verifying review feedback (`amo-review`).
- Commit messages (`git-smart-commit`).

## Context Triage

Classify context before writing:

- **Target context** (use as content): verified facts, requirements, audience, product boundaries, accepted decisions, and real constraints belonging in the artifact.
- **Reference context** (use as form only): tone, structure, or formatting conventions to emulate without copying foreign product facts.
- **Process & excluded context** (drop unless explicitly requested): chat back-and-forth, agent workflow traces, debugging detours, rejected options, and unverified assumptions.

## Key Rules

- Center strictly on the target subject and audience; never copy reference-project facts or invent metrics, dates, or capabilities.
- Do not mention the conversation, the agent, debugging struggles, or unsolicited "notes/limitations" sections unless requested.
- Preserve intended structure when editing an existing document and prune stale or off-target remnants.
- Write to disk only when the user specifies or approves the target file/location (following the project's designated document conventions).

## Output

Match the user's language. When writing to an approved file, report the updated file link and a concise summary of changes. When outputting drafted content in chat, emit the clean artifact directly:

```text
📝 [amo-draft] <Title or clean copy>
...
```
