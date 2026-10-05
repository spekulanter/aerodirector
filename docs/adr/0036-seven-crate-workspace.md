# ADR 0036 — Crates

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #35.

## Context

Fourteen crates add unmeasured complexity before vertical slices.

## Decision

Seven packages: aero-core, aero-dji, aero-media, aero-engine, aero-platform, aero-mcp, apps/desktop. Pure core/DJI have no IO/FFmpeg/Win32; desktop composes actor/store and binary targets.

## Alternatives

Original fourteen-crate split; cyclic crate dependencies; platform IO in core.

## Consequences

Dependency rules in ARCHITECTURE; binary placement is a layout interpretation, not new subsystem scope. Split only with measured compile/dependency benefit.

## Overturned-by-spike

Measured compile time may justify later split; no automatic architecture expansion.

Evidence: [Claude response, C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

