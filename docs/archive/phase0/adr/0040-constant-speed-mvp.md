# ADR 0040 — Speed ramps

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #36.

## Context

Ramp engine/UI adds scope before dependable edit/export.

## Decision

Constant rational speed + high-rate conform in MVP with exact native PTS containment. Reserve ramp, reverse and freeze-frame variants but reject their Commands in v1 with `UNSUPPORTED_COMMAND`; their engine and UI ship Phase 2. Audio ducking is also Phase 2, while reverse shuttle transport remains separate from a reverse timeline item.

## Alternatives

- **Nearest-frame remapping:** rejected because it violates exact native PTS containment.
- **Ramp engine before ramp UI:** rejected because it adds deferred complexity without a complete usable feature.
- **MVP optical flow:** rejected because it adds an unproven retiming and compute contract.

## Consequences

Default speed/conform audio mute; opt-in item atempo for constant speed only. Conform and sequence-rate changes report moved boundaries.

## Overturned-by-spike

SP-07 source/time fixtures and core properties; Phase 2 ramps need new acceptance tests.

Evidence: [Claude response, C01/C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

