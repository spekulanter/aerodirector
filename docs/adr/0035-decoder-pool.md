# ADR 0035 — Decoders

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #22.

## Context

One decoder per media cannot serve distant timeline instances independently.

## Decision

Per-active-stream contexts pooled by media/tier/device, seek serialized, forward-GOP affinity; v1 live set cap seven. Admit memory including DPB/queues/staging/textures; generation-fenced resources.

## Alternatives

One FrameSource/context per source; unlimited prefetch/decoded frames.

## Consequences

Two tracks/transitions + two prefetch + paused original; exceed cap via cached sections. Frame keys include source generation and tier.

## Overturned-by-spike

SP-05 distant-time/mixed-rate/churn/budget/worker tests.

Evidence: [Claude response, C14](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

