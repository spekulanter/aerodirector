# ADR 0016 — Footage intelligence

Status: accepted planning decision; runtime gates pending. Decision-table coverage: proposal §8; #30 supporting.

## Context

Rich analysis is outside the manual vertical slice and may expose private footage.

## Decision

L0 ingest in MVP; hierarchical local L1–L4 analysis/search and reviewed AI labels in Phase 2, telemetry-first. Cloud vision only explicit approved egress.

## Alternatives

Full analysis before V0; automatic provider upload on import.

## Consequences

Derived results are not undoable revisions; models/artifacts version/hash keyed, inference worker added when L3 ships.

## Overturned-by-spike

Later measured analysis gates; SP-08 metadata corpus and SP-10 privacy constrain inputs/egress.

Evidence: [Claude response, C04/C20/C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

