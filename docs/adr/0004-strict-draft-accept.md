# ADR 0004 — Draft accept / Stale drafts / Revert

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #5–7.

## Context

Human changes while an agent works make stale compiled Ops unsafe.

## Decision

MVP accepts only when editable main head equals draft base inside the commit transaction. Human accept is one undo step. Stale drafts offer Regenerate or Review only. Whole-state revert produces a reviewed draft; selective revert is Phase 2.

## Alternatives

Replay stale Ops; unchecked partial accept; mandatory rebase for MVP.

## Consequences

Ruling 2 makes conservative rebase a V2 stretch, first cut if late; new-draft recomputation/exclusion and current-main review are required if built.

## Overturned-by-spike

SP-09 gates strict accept/undo. Footprint tests gate only optional rebase, never permission to weaken base equality.

Evidence: [Claude response, C02](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

