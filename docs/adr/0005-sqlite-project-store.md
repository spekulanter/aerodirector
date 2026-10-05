# ADR 0005 — Store

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #11.

## Context

Edits, receipts and required jobs need one durable transactional authority.

## Decision

Use .aerodir folder + SQLite WAL/FULL with dedicated actor OS thread, bounded channel 256, LockFileEx byte lock and durable outbox. JSON manifest is descriptive; snapshots live in DB.

## Alternatives

Loose JSON files; Tokio-owned SQLite; WAL/NORMAL without a weaker durability promise.

## Consequences

Commit before publication/acknowledgment; checkpoint idle ≥2 s or WAL >64 MiB, TRUNCATE on close; typed disk-full failures. Back up before migrations.

## Overturned-by-spike

SP-09 durability/latency; NORMAL requires a new ADR and explicit weaker UI guarantee.

Evidence: [Claude response, C04–C05](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

