# Campus Bulletin Board (Paskil) — Always-On Agent Rules

## 1. Mandatory `atb` Token-Saving Workflow
Always use `atb` CLI tools first to minimize context and token usage across every turn:
- **Session start:** Run `atb mem orient` (and `atb mem search -p campus-bulletin-board "<topic>"` if needed).
- **Search & locate:** Use `atb grep "<pattern>" <path>` and `atb find "<glob>" <path>` before reading files.
- **Inspect structure:** Use `atb outline <file>` or `atb symbols <dir> --find <name>` before reading implementations.
- **Targeted reads:** Use `atb read <file> <start> <end>` or `atb read <file> <keyword> <context>` instead of reading entire large files.
- **Shrink command output:** Wrap tests, builds, migrations, and git logs with `atb shrink <cmd>` (e.g., `atb shrink npm test`, `atb shrink npm run build`).
- **Save verified milestones:** Record completed fixes/decisions with `atb mem save -p campus-bulletin-board <kind> "<summary>"`.

See [atb skill](.agents/skills/atb/SKILL.md) for the full command reference.

## 2. Verification & Code Discipline
- Keep changes minimal, localized, and verified against `backend` tests (`npm test`) and `frontend` production build (`npm run build`).
- Do not cite file paths, symbols, or test results you did not directly observe in tool output.
