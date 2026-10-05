# ADR 0037 — Interop

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #16.

## Context

D3D11VA→compositor→encoder GPU sharing is not proven by separate APIs working.

## Decision

No v1 zero-copy claim; downloaded/uploaded system-memory originals and encoder input. Record decode/compositor/encoder devices/LUIDs/formats/transfer; prefer same adapter, explicit validated QSV exception.

## Alternatives

Assumed zero-copy; hidden cross-adapter transfer.

## Consequences

Cross-adapter paths labeled, backend/driver included in plan hash. Shared-memory worker transport still incurs copy cost.

## Overturned-by-spike

G7 later, not SP-03 v1 pass requirement; SP-02/SP-03 measure current route.

Evidence: [Claude response, C08](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

