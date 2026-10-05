# ADR 0017 — Tool surface

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #29.

## Context

Agents need explicit handles and a compact coherent mutation API.

## Decision

One registry, ~20 tools; timeline_apply accepts 1–50 typed Commands atomically. Required request/target/task handles, expected_rev for draft edits, job handles for >5 s, job_wait ≤45 s; no raw Ops/shell tools. Generated static offline catalog.

## Alternatives

Separate agent logic; implicit current draft; dynamic offline placeholder catalog.

## Consequences

Catalog hash handshake; offline APP_NOT_RUNNING; per-connection bounded IDs/frames. Draft_create obtains its result ID, so cannot require existing draft_id.

## Overturned-by-spike

SP-11 real-client A/B: sugar only ≥10 percentage-point success gain; SP-10 authorization remains mandatory.

Evidence: [Claude response, C19](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

