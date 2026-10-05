# ADR 0025 — Packaging

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #1,32 supporting.

## Context

Clean Windows installs need known runtimes, DLL layout and public release identity.

## Decision

NSIS per-user, WebView2 Evergreen bootstrap/minimum runtime plus offline variant; pinned binaries/notices. Cloud signing hook, SHA-256/RFC3161 and signature verification; signing before public release.

## Alternatives

MVP MSI; dev-PATH reliance; unsigned public binaries.

## Consequences

No WSL supervisor in MVP. Signed-manifest updater is Phase 3+, Labs off by default; migration/replacement rights respected.

## Overturned-by-spike

SP-01 clean/non-ASCII install/upgrade/uninstall; signing remains release gate.

Evidence: [Claude response, C24](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

