# ADR 0022 — Human control

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #5,27,31 supporting.

## Context

Prompt injection and valid agent grants must not authorize irreversible user actions.

## Decision

Human-only accept/main undo/settings/trusted-mode controls; final agent export requires confirmation. Agent mutations remain owned drafts with server-enforced budgets and cancelled-task rejection.

## Alternatives

Agent actor claims; blanket trusted bypass; direct agent main edits.

## Consequences

Defense at registry and CommandBus. Later out-of-root import requires human approval; agent import deferred to Phase 2.

## Overturned-by-spike

SP-10 forged actor/ownership/cancel; SP-11 review/export confirmation.

Evidence: [Claude response, C17/C19](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

