# AGENTS.md — instructions for coding agents

## Governing rule

> **No infrastructure, hardening or documentation without a named user-visible need in the current
> milestone.**

Time to a useful product is the main constraint. Prefer mature libraries, simple deterministic code,
small vertical slices and testing on real DJI Mini 3 footage.

## Read first

1. [`docs/ROADMAP.md`](docs/ROADMAP.md) — milestones (A0 → B → D → A1 → C → R/E) and the active
   slice.
2. [`docs/PLAN.md`](docs/PLAN.md) — active architecture and hard boundaries.
3. [`docs/A0_DAY1_CHECKS.md`](docs/A0_DAY1_CHECKS.md) — measured Mini 3 / MLT / encoder facts.
4. [`docs/DJI_MEDIA.md`](docs/DJI_MEDIA.md) — DJI format reference.

`docs/archive/` is history (the superseded Phase 0 plan and ADRs). Do not treat it as
requirements, and do not restore SP-gate work.

## Hard rules

- **Never modify, move, rename or delete user source media.**
- **`aero-api` is the only project-state mutator.** UI, One Tap, AI and MCP call it. They never
  edit `aero-core` state directly or reimplement commands.
- **Every logical edit is safe.** It is revision-checked, validated and undoable, and atomic
  (`EditBatch`) when it is one action.
- **Renderer files are generated output.** MLT XML and FFmpeg graphs are built from AeroDirector
  state and never read back as the project.
- **Time arithmetic:**
  - Use integer flicks for sequence time.
  - Use exact rational source time.
  - Never use floating point.
- **Proxies keep the editorial mapping.** A proxy keeps the original's rational rate, frame count
  and start time.
- **Processes:**
  - Launch processes with argument arrays only, never shell strings.
  - The app generates renderer commands.
  - An AI or user string never becomes a filtergraph, MLT property or command fragment.
- **AI and MCP get no internals.** They never get raw FFmpeg/MLT arguments, shell execution,
  arbitrary filesystem paths, or deletion of user files.
- **Licences:**
  - Check the licence before adding a crate, npm package or binary.
  - No GPL/AGPL dependency may be linked into the app.
  - A local GPL dev runtime (melt/ffmpeg subprocess) is allowed for development but must never be
    bundled (see ROADMAP R).
- **Privacy:**
  - The repo is open source.
  - Never commit owner footage, GPS, serials, owner paths, or hashes, sizes or mtimes of owner
    files.
  - Never read, log or transmit AI-provider credentials.
  - No DJI logos, LUTs or other copyrighted DJI assets.

## Environment

- **Product:** Windows 11 x64. The repo is at `C:\dev-aerodirector\aerodirector` (WSL
  `/mnt/c/dev-aerodirector/aerodirector`).
- **WSL:** pure crates build and test there:
  - `cargo test --workspace --exclude aerodirector`
  - use an ext4 `CARGO_TARGET_DIR`, e.g. `~/.cache/aerodirector/target-<task>`
- **Windows:** desktop, FFmpeg and MLT work run natively:
  - `powershell.exe -File scripts/win.ps1 -Task test|dev|build`
- **Footage:**
  - The owner's Mini 3 footage is read-only and outside the repo.
  - Automated tests use synthetic lavfi fixtures.

## Definition of done

- **Workflow:** develop directly in the shared application checkout, with small commits as
  recovery points. New PRs are not required unless the owner requests one.
- **Scope:** finish one coherent user-visible workflow at a time and define an explicit acceptance
  test. Run the app during development and keep each checkpoint usable.
- **Integration:** preserve source branches and the recovery archive. Review overlapping changes
  before integrating; a preserved commit or a mergeable PR is not proof that its feature works.
- **Checks:** the following are green.
  - `cargo fmt --check`
  - `cargo clippy -D warnings`
  - `cargo test`
  - TypeScript typecheck and lint, when the UI changed
- **Tests:** keep them proportional. Unit/property tests cover time and model logic. A small smoke
  render covers the renderer.
- **Docs:** update ROADMAP/PLAN only when a boundary or milestone changes.

## Review

- **Ordinary work:** green tests plus at most one reviewer.
- **Second strong review is required only for:**
  - the engine boundary
  - RenderGraph
  - the `aero-api` contract
  - the project file format
  - frame/time mapping
  - protection rules
  - licensing/distribution
