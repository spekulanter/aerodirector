# ADR 0003 — Sequence time / Source time

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #3–4.

## Context

Frame and sample boundaries need one exact sequence domain; arbitrary source timescales cannot be rounded losslessly.

## Decision

Persist integer flicks at whitelisted rational rates, frame/sample-aligned and ≤24 h. Expose exact frame/sample conversion APIs. Preserve native rational source PTS, i128 comparisons and half-open containment everywhere; no float time arithmetic.

## Alternatives

Persist sequence frame/sample indices; rounded source flicks; nearest-frame remap.

## Consequences

Large source ticks serialize as strings. Sequence conform is explicit. Ruling 3 settles sequence storage.

## Overturned-by-spike

SP-09 exactness properties / SP-07 source fixtures; any failure requires corrected model, not relaxed selection.

Evidence: [Claude response, C01](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

