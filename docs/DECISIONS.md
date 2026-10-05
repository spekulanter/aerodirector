# AeroDirector decisions

This is the current ADR index, not a second proposal. Authority: [Polly synthesis](proposal/POLLY_SYNTHESIS.md) → [Claude response decision table/resolutions](proposal/CLAUDE_RESPONSE.md#2-consolidated-decision-table) → unchanged [proposal](proposal/ARCHITECTURE_PROPOSAL.md) → [Codex critique](proposal/CODEX_CRITIQUE.md) → research → [brief](../Hlavny%20Prompt.txt). Superseded source positions are historical evidence only.

All ADRs are planning decisions; none implies a passed spike. Every ADR includes Context / Decision / Alternatives / Consequences / Overturned-by-spike. “Overturned-by-spike” identifies resolving evidence or an implemented alternative, not permission to waive a safety/quality gate. Fixed policies need an explicit replacement ADR or owner-approved scope change.

Rulings applied: SP-03 fixed gates then wgpu within 15% tie-break; MVP strict accept with regenerate/review only and optional rebase stretch; persisted integer flicks with exact conversions/native source PTS; move development to C:\\dev\\aerodirector before SP-01 unless vetoed; license-neutral audited LGPL default; Mode A + assisted external launch only, Mode B deferred. Q1–Q3 remain in [roadmap](ROADMAP.md#owner-actions-and-policy-letters).

## Consolidated decision-table coverage

Names and row numbers follow the response table, with the rulings above applied.

| Row | Area | ADR |
|---|---|---|
| 1 | Platform/shell | [0001 — Platform/shell](adr/0001-tauri-shell.md) |
| 2 | Edit path | [0002 — Edit path](adr/0002-command-layer.md) |
| 3 | Sequence time (Ruling 3) | [0003 — Sequence time / Source time](adr/0003-flicks-and-native-pts.md) |
| 4 | Source time | [0003 — Sequence time / Source time](adr/0003-flicks-and-native-pts.md) |
| 5 | Draft accept | [0004 — Draft accept / Stale drafts / Revert](adr/0004-strict-draft-accept.md) |
| 6 | Stale drafts (Ruling 2) | [0004 — Draft accept / Stale drafts / Revert](adr/0004-strict-draft-accept.md) |
| 7 | Revert | [0004 — Draft accept / Stale drafts / Revert](adr/0004-strict-draft-accept.md) |
| 8 | Idempotency | [0031 — Idempotency](adr/0031-mutation-receipts.md) |
| 9 | State domains | [0032 — State domains / Undo semantics](adr/0032-state-domains-and-undo.md) |
| 10 | Undo semantics | [0032 — State domains / Undo semantics](adr/0032-state-domains-and-undo.md) |
| 11 | Store | [0005 — Store](adr/0005-sqlite-project-store.md) |
| 12 | Sync folders | [0038 — Sync folders](adr/0038-local-projects-and-sync.md) |
| 13 | Media identity | [0034 — Media identity](adr/0034-strong-media-identity.md) |
| 14 | Compositor (Ruling 1) | [0007 — Compositor / Formats/export readback](adr/0007-renderer-bake-off.md) |
| 15 | Formats/export readback | [0007 — Compositor / Formats/export readback](adr/0007-renderer-bake-off.md); [0009 — Render parity](adr/0009-render-parity.md) |
| 16 | Interop | [0037 — Interop](adr/0037-explicit-system-memory-interop.md) |
| 17 | Preview surface | [0008 — Preview surface](adr/0008-native-preview-window.md) |
| 18 | Color | [0014 — Color](adr/0014-rec709-color.md) |
| 19 | Proxies | [0013 — Proxies](adr/0013-verified-proxies.md) |
| 20 | Export tiers | [0033 — Export tiers](adr/0033-h264-export-baseline.md); [0012 — Hardware capability detection](adr/0012-measured-capabilities.md) |
| 21 | Audio | [0029 — Audio](adr/0029-audio-clock-contract.md) |
| 22 | Decoders | [0035 — Decoders](adr/0035-decoder-pool.md) |
| 23 | Workers | [0011 — Workers](adr/0011-workers-and-scheduler.md) |
| 24 | Untrusted decode | [0042 — Untrusted decode / Low-integrity workers](adr/0042-low-integrity-decode.md) |
| 25 | Source protection | [0006 — Source protection](adr/0006-source-output-capabilities.md) |
| 26 | FFmpeg inputs | [0041 — FFmpeg inputs](adr/0041-ffmpeg-input-restrictions.md) |
| 27 | MCP authorization | [0030 — MCP authorization](adr/0030-mcp-authorization.md); [0022 — Human control](adr/0022-human-control.md) |
| 28 | MCP transport | [0018 — MCP transport](adr/0018-stdio-named-pipe.md) |
| 29 | Tool surface | [0017 — Tool surface](adr/0017-mcp-tool-surface.md) |
| 30 | Privacy | [0023 — Privacy](adr/0023-privacy-egress.md) |
| 31 | Agent modes (Ruling 6) | [0019 — Claude integration](adr/0019-claude-mode-a.md); [0020 — Codex integration](adr/0020-codex-mode-a.md); [0021 — Environment abstraction](adr/0021-environment-abstraction.md) |
| 32 | FFmpeg packaging | [0010 — FFmpeg packaging](adr/0010-ffmpeg-artifact.md); [0025 — Packaging](adr/0025-nsis-packaging.md) |
| 33 | Licensing default (Ruling 5) | [0026 — Licensing default](adr/0026-lgpl-default.md) |
| 34 | Phase order | [0028 — Phase order](adr/0028-vertical-slices.md) |
| 35 | Crates | [0036 — Crates](adr/0036-seven-crate-workspace.md) |
| 36 | Speed ramps | [0040 — Speed ramps](adr/0040-constant-speed-mvp.md) |
| 37 | Custom shaders | [0027 — Custom shaders / Effects](adr/0027-versioned-effects.md) |
| 38 | Testing | [0039 — Testing](adr/0039-independent-test-oracles.md) |
| 39 | Dev checkout (Ruling 4) | [0024 — Dev checkout](adr/0024-repo-location.md) |

## Additional proposal contracts retained

[0009 — Render parity](adr/0009-render-parity.md) records parity, [0012 — Hardware capability detection](adr/0012-measured-capabilities.md) capability detection, [0015 — DJI metadata](adr/0015-dji-extractors.md) DJI provenance and [0016 — Footage intelligence](adr/0016-local-footage-intelligence.md) deferred local analysis. [0025 — Packaging](adr/0025-nsis-packaging.md) covers signing/runtime packaging. Integration [0019 — Claude integration](adr/0019-claude-mode-a.md)/[0020 — Codex integration](adr/0020-codex-mode-a.md) and environment [0021 — Environment abstraction](adr/0021-environment-abstraction.md) are separate from permission [0030 — MCP authorization](adr/0030-mcp-authorization.md); transport security is not authorization.

## Source discrepancies requiring cross-review

- **C13 arithmetic:** its printed 29.97 samples/frame pattern disagrees with its absolute ceiling formula. From k=0 the formula gives 1602/1602/1601/1602/1601 (8008 per five frames). [Audio contract](VIDEO_ENGINE.md#audio-engine-contract-v1--c13-a-1a-19) follows the formula.
- **SP-03 comparison:** the full wgpu workload includes a title, while the D3D11 control omits it; Ruling 1 expects comparable throughput/p95 and does not specify which wins if metrics favor different backends. Pre-register common-subset/full-workload measurement and mixed-ranking rule before the bake-off. No passing gate is waived.
- **C19 handles:** “all mutations require draft_id” cannot literally apply to draft_create. [Project format](PROJECT_FORMAT.md#mutation-receipts-and-durable-jobs) requires the appropriate explicit target/ownership handles and returns the new draft ID at creation.
- **C06 export verification:** prose offers human “Export anyway,” while table row 13 describes strong verification of relinked media. Normal relink/export uses full verification; explicit human override pins the chosen generation and cannot waive a change during the job. No agent bypass is inferred.
- **C16/C18 Low IL:** the no-write promise presumes sources have higher integrity. GPU fallback to medium IL and low-labeled sources need explicit tested handling; [security](SECURITY.md#source-file-protection--c18) states the boundary rather than a universal sandbox guarantee.
- **Phase ordering:** CK-1 is listed among Phase 0 experiments but occurs after V0; complete SP-11 occurs before V2, with read-only/security coverage before V1. [Roadmap](ROADMAP.md) preserves those actual dependencies.

The response's mandatory V2 rebase, unconditional successful-wgpu tie-break and separate-build-clone wording are superseded by Rulings 2, 1 and 4 respectively. Research's default HTTP/headless adapters and older tool/config examples are superseded by C17/C19/C21. They must not be reinstated as current decisions. App-server experimental installed help vs evolving official guidance is a re-verification item, not an MVP dependency.
