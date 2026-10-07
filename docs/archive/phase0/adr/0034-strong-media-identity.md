# ADR 0034 — Media identity

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #13.

## Context

Sampled fingerprints cannot distinguish changes outside sampled windows.

## Decision

Locator → sampled BLAKE3 → full BLAKE3 identity; provisional cache namespace until strong verification. Strong IDs required for dedup/cross-project reuse/automatic relink; generation invalidation on changes.

## Alternatives

- **Sampled digest as content address:** rejected because it cannot detect changes outside sampled windows.
- **Silent weak-match relink or export:** rejected because it can bind the edit to different media without strong verification or human override.

## Consequences

Hash after proxy on volume budget; weak manual relink Verifying then confirm/offline. Explicit human verify/export override cannot waive mid-job source change.

## Overturned-by-spike

SP-07 sampled-identical/full-different fixtures and hash cost; warm cache benefit unverified.

Evidence: [Claude response, C06](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

