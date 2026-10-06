# AeroDirector — AI Drone Video Studio

AeroDirector is a local-first **Windows 11 desktop video editor**. It is optimized
for drone footage, especially DJI footage. You can work in two ways, and both
use the same project, timeline and video engine:

- **Manual:** a fast, premium, LightCut-simple editor with a real
  multi-track timeline.
- **AI:** describe the edit you want. An AI director — your own Claude Code or
  Codex, connected through AeroDirector's MCP server — builds it as a
  reviewable, reversible draft.

> **Status: Phase 0 (architecture spikes) in progress.** Partial slices of
> SP-01, SP-02, SP-08 and SP-09 are on `main`; no spike has passed its full
> gate yet. Start with [`docs/PLAN.md`](docs/PLAN.md) §7 for the dated
> snapshot.

AeroDirector is an independent product. It is not affiliated with or endorsed by
SZ DJI Technology Co., Ltd. The phrase "Optimized for DJI footage" describes
compatibility only.

## Core principles

- **Source files are untouched.** Original media is never modified.
  Editing is non-destructive and keeps project metadata only.
- **One command layer.** The UI, MCP tools and tests all issue the same
  validated commands.
- **AI edits are drafts.** They are reviewable and accepted only by a human.
  Every accepted change is undoable.
- **Local-first.** Data leaves the computer only when you explicitly allow it,
  and the UI shows when it does.
- **Subscription-friendly, policy-clean.** Claude Code and Codex connect to
  AeroDirector using their own official login. AeroDirector never touches
  credentials.

## Planned stack

| Area | Choice |
| --- | --- |
| Desktop shell | Tauri 2 |
| UI | React, TypeScript, Vite, Tailwind |
| Core engine | Rust, with SQLite (WAL) as the project store |
| Media | FFmpeg / FFprobe, using the LGPL build profile by default |
| Preview and export | One GPU compositor; wgpu vs D3D11 is decided by spike SP-03 |
| AI integration | MCP server (Rust `rmcp`), reached through a stdio shim and a per-user named pipe |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`docs/DECISIONS.md`](docs/DECISIONS.md) for the details.

## Documentation map

| Doc | Contents |
| --- | --- |
| [docs/PLAN.md](docs/PLAN.md) | **Consolidated plan.** Start here. |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | Users, workflows, MVP scope, acceptance |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Processes, crates, IPC, environment, packaging |
| [docs/VIDEO_ENGINE.md](docs/VIDEO_ENGINE.md) | Decode, proxies, jobs, renderer, audio, color, export |
| [docs/PROJECT_FORMAT.md](docs/PROJECT_FORMAT.md) | Project folder, SQLite, time model, revisions, cache |
| [docs/AI_DIRECTOR.md](docs/AI_DIRECTOR.md) | Footage intelligence, AI Director, drafts, auto edit |
| [docs/MCP_DESIGN.md](docs/MCP_DESIGN.md) | Transports, authorization, tool catalogue |
| [docs/CLAUDE_CODE_INTEGRATION.md](docs/CLAUDE_CODE_INTEGRATION.md) | Claude Code setup and policy stance |
| [docs/CODEX_INTEGRATION.md](docs/CODEX_INTEGRATION.md) | Codex setup and policy stance |
| [docs/DJI_MEDIA.md](docs/DJI_MEDIA.md) | DJI formats, telemetry, color profiles, LUTs |
| [docs/UI_UX.md](docs/UI_UX.md) | Visual identity, screens, timeline, keyboard |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, source protection, MCP auth, privacy |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy, fixtures, render oracles |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phases, Phase 0 spikes, criterion-to-milestone mapping |
| [docs/DECISIONS.md](docs/DECISIONS.md) | ADR index (`docs/adr/`) |
| [docs/research/](docs/research/) | Phase 0 research reports with evidence |
| [docs/proposal/](docs/proposal/) | Proposal → critique → response → synthesis trail |
| [AGENTS.md](AGENTS.md) / [CLAUDE.md](CLAUDE.md) | Instructions for coding agents |

## License

Apache-2.0 (see [LICENSE](LICENSE) and [ADR 0043](docs/adr/0043-open-source-license.md)). Not affiliated with or endorsed by DJI.
