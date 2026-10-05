# ADR 0009 — Render parity

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #15,18; C23.

## Context

Sharing shaders does not alone prove source timing, color correctness or resolution independence.

## Decision

One pinned plan/compiler/evaluator for preview/export. G9 uses originals at equal output size, exact boundaries and mean ≤1/255 / p99 ≤3/255 over ≥100 frames; independent oracles are separate.

## Alternatives

Visual similarity only; two matching implementations as sole oracle.

## Consequences

Proxy precision and lossy final decode are reported separately; normalized units, versioned nodes, deterministic pre-encode audio.

## Overturned-by-spike

SP-03/SP-07 parity/oracle gates; unsupported effects need passing cached sections or approved exclusion.

Evidence: [Claude response, C07/C10/C23](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

