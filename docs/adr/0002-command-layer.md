# ADR 0002 — Edit path

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #2.

## Context

UI and agents must share validation, invertibility and edit semantics.

## Decision

All edits are typed Commands compiled to invertible Ops through a single-writer ProjectActor; clients never write the store directly.

## Alternatives

- **Independent UI and MCP edit logic:** rejected because it duplicates validation and can diverge on undo semantics.
- **Agent-supplied raw Ops or FFmpeg arguments:** rejected because it bypasses typed Command validation and exposes low-level execution.

## Consequences

Persist Command intent and footprints alongside Ops/inverses; authorize at the bus as well as tool adapter.

## Overturned-by-spike

SP-09 must establish atomicity and inverse correctness; no alternate mutation path.

Evidence: [Claude response, C02–C05](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

