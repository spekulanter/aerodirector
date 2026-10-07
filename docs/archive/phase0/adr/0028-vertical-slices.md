# ADR 0028 — Phase order

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #34.

## Context

A headless editor before usable playback front-loads risk and effort.

## Decision

Phase 0 gates → packaged manual V0 → real manual V1 including W2 ratings and pick/reject + read-only MCP → draft/AI V2 with all 18 canonical [PRODUCT_SPEC §6 criteria](../PRODUCT_SPEC.md#6-mvp-acceptance-tests-brief-60-made-measurable). CK-1 after V0. Constant speed MVP; ramps Phase 2; rebase V2 stretch.

## Alternatives

- **MCP-first headless Phase 1a:** rejected because it front-loads agent plumbing before usable manual playback and export.
- **Mandatory MVP Mode B:** rejected because it depends on unresolved policy authorization.
- **Mandatory MVP rebase:** rejected because it adds unproven conflict machinery beyond strict acceptance.
- **Mandatory MVP speed ramps:** rejected because it expands engine and UI scope before constant-speed editing is dependable.

## Consequences

Measure lower-tier host effort before expansion; only passing substitutes/owner scope changes close failures.

## Overturned-by-spike

CK-1 cost/workload checkpoint; compare GStreamer/GES/cached sections if necessary.

Evidence: [Claude response, C22 + Ruling 2](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

