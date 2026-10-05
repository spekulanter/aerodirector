# ADR 0024 — Dev checkout

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #39.

## Context

Nextcloud syncing build output and live SQLite/WAL risks corruption and poor performance.

## Decision

Ruling 4 moves development repo to C:\dev\aerodirector before SP-01/first code, unless owner vetoes. Planning may remain here until then. Windows-native builds authoritative; WSL edits/pure tests only.

## Alternatives

Build in synchronized planning root; separate-clone wording as governing rule; Linux release build.

## Consequences

Separate target/node_modules per OS; typed win.ps1 bridge; no move performed by this documentation task.

## Overturned-by-spike

Owner veto only; SP-01 verifies documented unsynced Windows build path.

Evidence: [Claude response, C25 + Ruling 4](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

