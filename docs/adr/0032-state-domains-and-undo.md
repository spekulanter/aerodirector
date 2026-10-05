# ADR 0032 — State domains / Undo semantics

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #9–10.

## Context

Derived jobs cannot pollute undo or render reproducibility.

## Decision

Separate editable revisioned branch state, audited non-undoable registry and nonrevisioned derived state. Snapshot all editable state; jobs pin full manifest. Branch undo/redo append transactions; new edit clears redo; migration backs up/resets stacks.

## Alternatives

System proxy-ready Ops; partial snapshots; raw log inverse scanning as redo.

## Consequences

Registry/cache changes do not stale drafts. Source generation/asset/node/engine/route pins detect changed renders.

## Overturned-by-spike

SP-09 churn/undo/accept/outbox/hash tests; migration goldens.

Evidence: [Claude response, C04](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

