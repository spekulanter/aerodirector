# ADR 0036 — Crates

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #35.

## Context

Fourteen crates add unmeasured complexity before vertical slices.

## Decision

Seven packages: aero-core, aero-dji, aero-media, aero-engine, aero-platform, aero-mcp, apps/desktop. `aero-core` and `aero-dji` are pure, with no IO, FFmpeg or Win32 dependencies. `aero-dji` parses supplied metadata bytes; `aero-media` owns probing and FFmpeg adapters; `aero-platform` owns process launch. Desktop composes the actor, store and binary targets.

## Alternatives

- **The original fourteen-crate split:** rejected because it adds unmeasured dependency and compilation overhead before vertical slices.
- **Cyclic crate dependencies:** rejected because the approach breaks composable ownership and test boundaries.
- **Platform IO in core:** rejected because it prevents pure cross-platform model tests.

## Consequences

Dependency rules in ARCHITECTURE; binary placement is a layout interpretation, not new subsystem scope. Split only with measured compile/dependency benefit.

## Overturned-by-spike

Measured compile time may justify later split; no automatic architecture expansion.

Evidence: [Claude response, C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

