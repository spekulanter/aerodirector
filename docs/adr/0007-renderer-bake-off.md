# ADR 0007 — Compositor / Formats/export readback

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #14–15.

## Context

End-to-end rendering cost and correctness must precede backend preference.

## Decision

SP-03 compares wgpu primary with D3D11 control on locked gates. Reject any failing renderer. If both pass, choose wgpu only when throughput and preview p95 are within 15% of control; otherwise faster eligible renderer (Ruling 1). GPU converts f16 to NV12/P010 before ≤3-frame readback.

## Alternatives

Unconditional wgpu; unconditional D3D11; building two full libraries before measurement.

## Consequences

Backend-specific shader library follows winner. Normalize spatial parameters; pre-register control/title asymmetry and mixed-metric ranking.

## Overturned-by-spike

SP-03 absolute gates decide; both failing requires implemented CPU-assisted substitute or owner scope change.

Evidence: [Claude response, C07](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

