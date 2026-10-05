# ADR 0040 — Speed ramps

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #36.

## Context

Ramp engine/UI adds scope before dependable edit/export.

## Decision

Constant rational speed + high-rate conform in MVP with exact native PTS containment. Reserve curve variant but reject in v1; speed-ramp engine and UI ship Phase 2.

## Alternatives

Nearest-frame remap; implementing ramp engine before ramp UI; optical flow MVP.

## Consequences

Default speed/conform audio mute; opt-in item atempo for constant speed only. Conform and sequence-rate changes report moved boundaries.

## Overturned-by-spike

SP-07 source/time fixtures and core properties; Phase 2 ramps need new acceptance tests.

Evidence: [Claude response, C01/C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

