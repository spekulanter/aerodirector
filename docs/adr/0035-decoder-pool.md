# ADR 0035 — Decoders

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #22.

## Context

One decoder per media cannot serve distant timeline instances independently.

## Decision

Per-active-stream contexts pooled by media/tier/device, seek serialized, forward-GOP affinity; v1 live set cap seven. Admit memory including DPB, queues, staging and textures within the governing SP-03 ceilings: process-tree RAM ≤1.5 GiB and VRAM ≤2 GiB. Resources are generation-fenced.

## Alternatives

- **One decoder context per source:** rejected because it cannot serve distant clip instances independently.
- **Unlimited prefetch and decoded frames:** rejected because it can exceed the fixed RAM and VRAM gates.

## Consequences

Two tracks/transitions + two prefetch + paused original; exceed cap via cached sections. Frame keys include source generation and tier.

## Overturned-by-spike

SP-05 distant-time/mixed-rate/churn/budget/worker tests.

Evidence: [Claude response, C14](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

