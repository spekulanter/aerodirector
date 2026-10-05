# ADR 0011 — Workers

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #23.

## Context

Long jobs and short untrusted frame reads have different lifetimes; GPU/IO contention harms preview.

## Decision

Per-job long workers plus persistent Low-IL frame worker; recycle after 500 requests or 2 GiB RSS. Atomically admit full resource vectors with permanent preview reservation and thread/IO limits.

## Alternatives

Spawn for every frame; unrestricted job concurrency; CPU priority alone.

## Consequences

Pause at safe segments or cancel/restart background work. Cancel ack ≤200 ms, process tree ≤2 s, owned cleanup ≤5 s. GPU reset is shared risk.

## Overturned-by-spike

SP-05 contention/crash/latency; SP-10 integrity/GPU tests.

Evidence: [Claude response, C15–C16](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

