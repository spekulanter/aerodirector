# ADR 0014 — Color

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #18.

## Context

V1 needs a bounded domain contract rather than implicit HDR/scene-linear claims.

## Decision

SDR Rec.709 display-referred f16 with C-1…C-8: source adjustment, full-strength technical transform, explicit encoded/linear nodes, creative LUT intensity, fixed HLG→SDR recipe, tagged limited-range output.

## Alternatives

- **Scene-linear wide-gamut or HDR in v1:** rejected because it expands the color and display contract beyond bounded SDR delivery.
- **Technical LUT intensity:** rejected because it breaks the full-strength input-profile transform.
- **Automatic display color claims:** rejected because it cannot be made without validated display and ICC handling.

## Consequences

Own tetrahedral .cube/oracles; user-supplied DJI LUTs; non-sRGB SDR swapchain, no v1 ICC. HLG knee/gamut math locked in SP-07.

## Overturned-by-spike

SP-07 independent f64/domain and real-LUT tests; changed math is a new node version.

Evidence: [Claude response, C10](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

