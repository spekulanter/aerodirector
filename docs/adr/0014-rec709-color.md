# ADR 0014 — Color

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #18.

## Context

V1 needs a bounded domain contract rather than implicit HDR/scene-linear claims.

## Decision

SDR Rec.709 display-referred f16 with C-1…C-8: source adjustment, full-strength technical transform, explicit encoded/linear nodes, creative LUT intensity, fixed HLG→SDR recipe, tagged limited-range output.

## Alternatives

Scene-linear wide-gamut/HDR v1; technical LUT intensity; automatic display color claims.

## Consequences

Own tetrahedral .cube/oracles; user-supplied DJI LUTs; non-sRGB SDR swapchain, no v1 ICC. HLG knee/gamut math locked in SP-07.

## Overturned-by-spike

SP-07 independent f64/domain and real-LUT tests; changed math is a new node version.

Evidence: [Claude response, C10](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

