# ADR 0038 — Sync folders

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #12.

## Context

WAL shared-memory state and sync/network filesystems cannot safely be treated as ordinary local storage.

## Decision

Refuse network/redirected project volumes; persistent sync-folder warning with Move project and consistent sync-safe package export; never live-sync open project.

## Alternatives

- **One-time sync warning:** rejected because it does not keep the unsupported live-sync risk visible.
- **PID-based stale-lock inference:** rejected because it can mistake PID reuse for lock ownership.
- **Live WAL sync as backup:** rejected because it cannot ensure a consistent database and shared-memory state.

## Consequences

Use online backups + manifest/assets, closed package. Cache outside sync by default; OS lock authority is LockFileEx.

## Overturned-by-spike

SP-09 lock/backup/durability; unsupported filesystem never labeled certified.

Evidence: [Claude response, C05](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

