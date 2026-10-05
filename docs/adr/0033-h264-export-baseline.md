# ADR 0033 — Export tiers

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #20.

## Context

LGPL default cannot guarantee high-quality CPU HEVC/Main10 everywhere.

## Decision

Guarantee tested H.264 High/Main 8-bit SDR + AAC/MP4 via h264_mf with hardware off on supported Win11; N requires Media Feature Pack. HEVC/Main10 and HW routes validated-only; explicit user-supported alternatives.

## Alternatives

Universal HEVC software promise; silent 10→8-bit downgrade; untested OpenH264/DNxHR as fallback.

## Consequences

SP-02 locks advertised size/rate/bitrate, GPU-less 1080p30/2160p30, SSIM ≥0.97/crop quality; baseline availability tier is not H.264 Baseline profile.

## Overturned-by-spike

SP-02 miss → evaluated route or Q1/scope owner decision; no waiver of software baseline.

Evidence: [Claude response, C12](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

