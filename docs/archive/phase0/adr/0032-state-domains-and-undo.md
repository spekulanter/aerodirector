# ADR 0032 — State domains / Undo semantics

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #9–10.

## Context

Derived jobs cannot pollute undo or render reproducibility.

## Decision

Separate editable revisioned branch state, audited non-undoable Registry (including raw and registered `RecordedTelemetry` with provenance) and nonrevisioned Derived state (including `DerivedTelemetry` computations and analysis). Manual ratings and pick/reject selections are editable Commands, not derived AI labels. Snapshot all editable state; jobs pin full manifest. Branch undo/redo append transactions; new edit clears redo; migration backs up/resets stacks.

## Alternatives

- **System proxy-ready Ops:** rejected because the approach pollutes editable revisions and undo with derived readiness.
- **Partial snapshots:** rejected because it cannot reproduce the complete editable state.
- **Raw inverse-log scanning as redo:** rejected because it does not preserve explicit branch stack semantics.

## Consequences

Registry/cache changes do not stale drafts. Source generation/asset/node/engine/route pins detect changed renders.

## Overturned-by-spike

SP-09 churn/undo/accept/outbox/hash tests; migration goldens.

Evidence: [Claude response, C04](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

