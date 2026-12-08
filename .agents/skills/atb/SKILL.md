---
name: atb
description: >-
  Always-on token-saving CLI workflow using the `atb` toolbox for memory orientation,
  targeted code search, symbol outlines, line-sliced reads, and command output shrinking.
  Use on every task in this repository before reading full files or running verbose commands.
---

# ATB Token-Saving Runbook

Use `atb` by default on every exploration, edit, test, and build step.

## 1. Memory & Context
- `atb mem orient` — load project context (`<800` tokens)
- `atb mem search -p campus-bulletin-board "<query>"` — find prior fixes/decisions
- `atb mem get <id>` — read a specific memory entry
- `atb mem save -p campus-bulletin-board <bugfix|decision|architecture> "<summary>"` — save verified work

## 2. Search & Targeted Reading
- `atb find "<pattern>" <dir> --max 30` — find files without flooding output
- `atb grep "<pattern>" <dir>` — token-capped search
- `atb outline <file>` — list functions/components/exports before reading
- `atb symbols <dir> --find <symbol>` — locate symbol definitions across files
- `atb read <file> <start> <end>` — read only the needed line range
- `atb read <file> <keyword> <context>` — read a window around a keyword

## 3. Shrinking Builds, Tests & Docs
- `atb shrink <command>` — compress noisy output (`npm test`, `npm run build`, `npm run migrate`, `git log`)
- `atb shrink --search "<query>"` — search spilled output if truncated
- `atb json <file> <key>` — inspect specific JSON keys
- `atb doc <file> "<query>"` — BM25 search inside Markdown/PDF docs
- `atb eval` / `atb gate --stats` — check token efficiency and PreToolUse gate stats
