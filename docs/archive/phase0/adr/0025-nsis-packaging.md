# ADR 0025 — Packaging

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #1,32 supporting.

## Context

Clean Windows installs need known runtimes, DLL layout and public release identity.

## Decision

NSIS per-user, WebView2 Evergreen bootstrap/minimum runtime plus offline variant; pinned binaries/notices. Cloud signing hook, SHA-256/RFC3161 and signature verification; signing before public release.

## Alternatives

- **MVP MSI:** rejected because it adds installer scope before the per-user NSIS path is proven.
- **Developer PATH reliance:** rejected because it fails on clean systems and permits unintended binary selection.
- **Unsigned public binaries:** rejected because it fails the public-release signing gate.

## Consequences

No WSL supervisor in MVP. Signed-manifest updater is Phase 3+, disabled by default; migration/replacement rights respected.

## Overturned-by-spike

SP-01 clean/non-ASCII install/upgrade/uninstall; signing remains release gate.

Evidence: [Claude response, C24](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

