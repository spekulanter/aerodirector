# AGENTS.md — instructions for coding agents (Codex, Claude Code, others)

## Read first

1. `docs/PLAN.md` — the consolidated plan and the current phase.
2. `docs/DECISIONS.md` and `docs/adr/` — decided architecture. Do not re-litigate
   an accepted ADR inside a feature PR. Propose a new ADR instead.
3. The topic doc for your area (see the map in `README.md`).

## Hard rules

These come from the product brief and the security model.

- **Never modify, move, rename or delete user source media.** All writes go
  through the guarded write path (see `docs/SECURITY.md`, source protection).
- **All edits go through the command layer.** No UI-only or MCP-only edit
  paths. MCP tools wrap commands; they never re-implement them.
- **Arithmetic on time:**
  - Use integer flicks for sequence time.
  - Use native rational PTS for source time.
  - Never use floating point.
- **Launching processes:**
  - Use argument arrays only, never shell strings.
  - Never let an AI or user string become an FFmpeg filtergraph or command
    fragment unvalidated.
  - The app generates FFmpeg operations from the render plan.
- **MCP tools must not expose:**
  - shell execution,
  - arbitrary filesystem paths,
  - deletion of user files.
- **Final render and other destructive or irreversible operations** require
  in-app human confirmation, not client-side elicitation. The only exception
  is an optional per-project trusted mode (brief section 45). It is off by
  default and shown with a visible badge. It only skips the confirmation for
  `render_final` writing into the project's `exports/` folder. It never skips
  draft acceptance and never allows overwriting an existing file.
- **AI edits are drafts.** Only a human can accept them, and accepting is
  strict: main must be unchanged since the draft's base revision.
- **No GPL, AGPL or non-commercial dependencies** in the default build profile.
  Check the license before adding any crate, npm package, model or binary, and
  record it.
- **Never read, log or transmit Claude/Codex credentials, tokens, emails or org
  IDs.** Detect CLI state only through the official status commands.
- **No copyrighted DJI assets** (logos, LUTs, UI) in the repository.
  Automated tests use synthetic fixtures; the private DJI corpus stays outside
  the repo.

## Environment

- **Platform:** the product is a Windows 11 x64 application. Windows-native
  builds are authoritative.
- **Repository location:** `C:\dev\aerodirector`, outside any sync folder
  (ADR: repository location).
- **WSL:** may be used for pure-logic Rust crates and docs. Platform, preview,
  FFmpeg and packaging work must be built and tested on Windows.
- **Path handling:** all Windows/WSL path conversion lives in the environment
  abstraction crate. Do not convert paths anywhere else.

## Definition of done

- Tests for the change pass: unit and property tests for model and time math;
  integration tests with synthetic lavfi fixtures for media.
- `cargo fmt`, `cargo clippy -D warnings`, the TypeScript typecheck and lint are
  all clean.
- Docs are updated when behavior or a decision changes.
- One focused PR per task.
