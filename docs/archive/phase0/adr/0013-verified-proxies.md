# ADR 0013 — Proxies

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #19.

## Context

DJI LRF and 8-bit proxies may differ in frame mapping and color precision.

## Decision

Browse vs timeline roles; generated 720p default codec chosen in SP-07. Full rational PTS/frame-count scan before timeline promotion; LRF also matches rotation/SAR/model color. Badge every 10→8-bit route.

## Alternatives

- **Always treating LRF as timeline-ready:** rejected because it assumes unverified timing and color equivalence.
- **Frame-index equivalence without rational mapping:** rejected because it misses timebase and preconform differences.
- **A fixed proxy codec without measurement:** rejected because it can miss seek, decode-cost or precision gates.

## Consequences

Ungraded proxy manifests pin timing/color/conform/chroma state; unknown LRF remains browse-only.

## Overturned-by-spike

SP-07 codec/mapping/precision gates; pick measured cheaper proxy with declared approximation if necessary.

Evidence: [Claude response, C11](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

