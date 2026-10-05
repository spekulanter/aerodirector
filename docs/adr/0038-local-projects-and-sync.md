# ADR 0038 — Sync folders

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #12.

## Context

WAL shared-memory state and sync/network filesystems cannot safely be treated as ordinary local storage.

## Decision

Refuse network/redirected project volumes; persistent sync-folder warning with Move project and consistent sync-safe package export; never live-sync open project.

## Alternatives

One-time warning; PID stale-lock inference; live WAL sync as backup.

## Consequences

Use online backups + manifest/assets, closed package. Cache outside sync by default; OS lock authority is LockFileEx.

## Overturned-by-spike

SP-09 lock/backup/durability; unsupported filesystem never labeled certified.

Evidence: [Claude response, C05](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

