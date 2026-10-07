# ADR 0003 — Sequence time / Source time

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #3–4.

## Context

Frame and sample boundaries need one exact sequence domain; arbitrary source timescales cannot be rounded losslessly.

## Decision

Persist integer flicks at whitelisted rational rates, frame/sample-aligned and ≤24 h. Expose exact frame/sample conversion APIs. Preserve native rational source PTS, i128 comparisons and half-open containment everywhere; no float time arithmetic.

## Alternatives

- **Persist sequence frame and sample indices separately:** rejected because it requires coordinating two storage domains instead of one exact flick lattice.
- **Rounded source flicks:** rejected because it loses native rational PTS precision.
- **Nearest-frame remapping:** rejected because it violates half-open source containment at boundaries.

## Consequences

Large source ticks serialize as strings. Sequence conform is explicit. Ruling 3 settles sequence storage.

## Overturned-by-spike

SP-09 exactness properties / SP-07 source fixtures; any failure requires corrected model, not relaxed selection.

Evidence: [Claude response, C01](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

