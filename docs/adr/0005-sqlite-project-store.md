# ADR 0005 — Store

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #11.

## Context

Edits, receipts and required jobs need one durable transactional authority.

## Decision

Use .aerodir folder + SQLite WAL/FULL with dedicated actor OS thread, bounded channel 256, LockFileEx byte lock and durable outbox. JSON manifest is descriptive; snapshots live in DB.

## Alternatives

- **Loose JSON files:** rejected because it cannot atomically commit edits, receipts and required jobs.
- **Tokio-owned SQLite:** rejected because it risks blocking the async executor and obscures dedicated writer ownership.
- **WAL/NORMAL with the same durability promise:** rejected because it cannot support the acknowledged-edit power-loss guarantee.

## Consequences

Commit before publication/acknowledgment; checkpoint idle ≥2 s or WAL >64 MiB, TRUNCATE on close; typed disk-full failures. Back up before migrations.

## Overturned-by-spike

SP-09 durability/latency; NORMAL requires a new ADR and explicit weaker UI guarantee.

Evidence: [Claude response, C04–C05](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

