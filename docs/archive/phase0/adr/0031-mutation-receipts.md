# ADR 0031 — Idempotency

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #8.

## Context

A stale revision cannot say whether a disconnected client's request committed.

## Decision

Require ≤64-character `request_id` on mutations and job starts; persist grant, task, request, digest and result/effect handle in the same transaction. V1 `task_start` uses a per-grant bootstrap namespace to create only a task and receipt atomically; V2 `draft_create` requires the returned `task_id` and uses the per-task namespace. Return same-digest receipt before preconditions; reused ID/different digest errors.

## Alternatives

- **Retry inference from the last transaction:** rejected because it cannot identify a particular request after concurrent edits or reconnect.
- **Best-effort in-memory deduplication:** rejected because it loses receipts on restart and permits duplicate effects.

## Consequences

UI uses same path. Retain through task +30 days and draft lifetime; receipt lookup read tool.

## Overturned-by-spike

SP-09 commit/disconnect/restart/concurrent retries; zero duplicate edit/job.

Evidence: [Claude response, C03](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

