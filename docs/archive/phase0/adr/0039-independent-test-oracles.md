# ADR 0039 — Testing

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #38.

## Context

Empty/filtered suites and matching bugs can look green.

## Decision

Independent rational/f64 color/audio oracles; ≤4 MB provenance/hash synthetic bitstreams; explicit suites fail zero cases; real Win32/MCP clients and Windows CI. Missing corpus/hardware is unverified.

## Alternatives

- **Self-referential render oracle:** rejected because it can reproduce the same bug as the renderer.
- **DOM tests as native HWND proof:** rejected because the approach does not exercise Win32 focus, DPI or lifecycle behavior.
- **Skipped hardware reported as passing:** rejected because the approach provides no evidence for the required route.

## Consequences

Trusted owner-triggered GPU runner, no fork PR execution/agent credentials; private DJI corpus; lossy decode separate from pre-encode parity.

## Overturned-by-spike

SP-01…SP-11 supply evidence; TESTING defines coverage and fixed gates.

Evidence: [Claude response, C23](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

