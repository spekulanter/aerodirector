# ADR 0007 — Compositor / Formats/export readback

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #14–15.

## Context

End-to-end rendering cost and correctness must precede backend preference.

## Decision

SP-03 compares wgpu primary with D3D11 control on locked gates and an identical two-source workload with LUT, transform, crossfade, minimal title and audio, including distant-time instances of the same source. Add the minimal title to the control before measuring. Reject any failing renderer. If both pass, choose wgpu only when throughput and preview p95 are within 15% of control; otherwise select the eligible renderer with higher export throughput (Ruling 1, clarified by docs-review R2). Preview p95 remains an absolute eligibility gate; when the throughput ranking and preview p95 ranking differ, export throughput decides. GPU converts f16 to NV12/P010 before ≤3-frame readback.

## Alternatives

- **Unconditional wgpu:** rejected because it could select a backend that fails fixed gates or materially trails export throughput.
- **Unconditional D3D11:** rejected because it discards the wgpu portability and shader benefits before comparable measurement.
- **Two complete effect libraries before measurement:** rejected because it doubles implementation effort before backend selection.

## Consequences

Backend-specific shader library follows winner. Normalize spatial parameters and pre-register the identical workload and export-throughput ranking before measurement; no title omission or common-subset result can substitute for the full-workload gates.

## Overturned-by-spike

SP-03 absolute gates decide; both failing requires implemented CPU-assisted substitute or owner scope change.

Evidence: [Claude response, C07](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

