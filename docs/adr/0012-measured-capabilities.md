# ADR 0012 — Hardware capability detection

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #20 supporting.

## Context

Listed encoders do not prove useful encode/mux/decode routes.

## Decision

Real bounded encode→mux→probe→decode per codec/depth/dimension/route, including software baseline; validate actual hardware decode format. Unknown differs from failed.

## Alternatives

Encoder-name checks; one 720p smoke test certifying all resolutions.

## Consequences

Cache by FFmpeg hash/adapter LUID/driver/configuration and invalidate/re-test changed or failed routes; show route identity.

## Overturned-by-spike

SP-02 1080p/4K and GPU-less tests; AMD/Intel-only claims require their hardware evidence.

Evidence: [Claude response, C12/C24](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

