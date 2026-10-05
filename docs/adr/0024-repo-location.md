# ADR 0024 — Dev checkout

Status: accepted and done — the owner moved the repository to C:\dev\aerodirector on 2026-10-05. Decision-table coverage: #39.

## Context

Nextcloud syncing build output and live SQLite/WAL risks corruption and poor performance.

## Decision

Ruling 4 moves development repo to C:\dev\aerodirector before SP-01/first code, unless owner vetoes. Planning may remain here until then. Windows-native builds authoritative; WSL edits/pure tests only.

## Alternatives

- **Build in the synchronized planning root:** rejected because it exposes build outputs and live SQLite/WAL to synchronization.
- **A separate clone as the governing requirement:** rejected because it is superseded by the owner-directed move to the unsynced checkout.
- **Linux release builds:** rejected because it cannot certify Windows-native platform and packaging behavior.

## Consequences

Separate target/node_modules per OS; typed win.ps1 bridge; the move was performed by the owner on 2026-10-05.

## Overturned-by-spike

Owner veto only; SP-01 verifies documented unsynced Windows build path.

Evidence: [Claude response, C25 + Ruling 4](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

