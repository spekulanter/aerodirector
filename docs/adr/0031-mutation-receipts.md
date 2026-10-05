# ADR 0031 — Idempotency

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #8.

## Context

A stale revision cannot say whether a disconnected client's request committed.

## Decision

Require ≤64-character request_id on mutations/job starts; persist grant/task/request + digest + result/effect handle in same transaction. Return same-digest receipt before preconditions; reused ID/different digest errors.

## Alternatives

Retry heuristic via last transaction; best-effort in-memory dedup.

## Consequences

UI uses same path. Retain through task +30 days and draft lifetime; receipt lookup read tool.

## Overturned-by-spike

SP-09 commit/disconnect/restart/concurrent retries; zero duplicate edit/job.

Evidence: [Claude response, C03](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

