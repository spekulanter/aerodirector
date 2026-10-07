# AeroDirector — AI Drone Video Studio

AeroDirector is a local-first **Windows 11 desktop video editor**. It is optimized
for drone footage, especially DJI footage. One Tap, Quick Adjust,
Full Studio and AI (in-app or your own agent over MCP) all edit the same project
and timeline:

- **One Tap:** pick a profile and length; get an editable cinematic highlight.
- **Quick Adjust / Studio:** refine it by hand, from simple sliders to a real timeline.
- **AI / MCP:** describe the change; it lands as an undoable edit that respects
  the parts you protected.

> **Status: milestone A0 (Personal Alpha) in progress.** See
> [`docs/ROADMAP.md`](docs/ROADMAP.md) for the milestone order and
> [`docs/PLAN.md`](docs/PLAN.md) for the architecture.

AeroDirector is an independent product. It is not affiliated with or endorsed by
SZ DJI Technology Co., Ltd. The phrase "Optimized for DJI footage" describes
compatibility only.

## Core principles

- **Source files are untouched.** Original media is never modified.
  Editing is non-destructive and keeps project metadata only.
- **One command layer.** The UI, MCP tools and tests all issue the same
  validated commands.
- **Automation stays editable.** One Tap and AI produce normal timelines and
  undoable edits, and never overwrite protected manual work.
- **Local-first.** Data leaves the computer only when you explicitly allow it,
  and the UI shows when it does.
- **Subscription-friendly, policy-clean.** Claude Code and Codex connect to
  AeroDirector using their own official login. AeroDirector never touches
  credentials.

## Stack

| Area | Choice |
| --- | --- |
| Desktop shell | Tauri 2 |
| UI | React, TypeScript, Vite |
| Core | Rust: `aero-core` (edit model), `aero-api` (only state mutator), `aero-dji`, `aero-media` |
| Rendering | RenderGraph → MLT / FFmpeg (commodity renderers, run as subprocesses) |
| AI integration | Local MCP server over `aero-api` (milestone D); in-app AI Director later (milestone C) |

## Documentation map

| Doc | Contents |
| --- | --- |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Milestones A0 → B → D → A1 → C → R/E. **Start here.** |
| [docs/PLAN.md](docs/PLAN.md) | Active architecture and hard boundaries |
| [docs/DJI_MEDIA.md](docs/DJI_MEDIA.md) | DJI formats and telemetry reference |
| [docs/archive/](docs/archive/) | Superseded Phase 0 plan, ADRs and research (history only) |
| [AGENTS.md](AGENTS.md) | Instructions for coding agents |

## License

Apache-2.0 (see [LICENSE](LICENSE)). Not affiliated with or endorsed by DJI.
