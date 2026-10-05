# CLAUDE.md

Follow [`AGENTS.md`](AGENTS.md). It is the single source of repository
instructions for all coding agents. This file only adds Claude-specific notes.

- When answering product or UX questions, prefer `docs/PRODUCT_SPEC.md`,
  `docs/UI_UX.md` and `docs/AI_DIRECTOR.md`. When a question touches
  architecture, follow `docs/DECISIONS.md`.
- **Claude Code integration:** never use `--bare`. It disables subscription
  authentication. Never launch `claude -p` in a directory that AeroDirector
  does not own, because hooks and `.mcp.json` there would run untrusted. See
  `docs/CLAUDE_CODE_INTEGRATION.md`.
- **Claude Code CLI flags:** re-verify them against the installed `claude --help`
  before you rely on them. They change frequently.
