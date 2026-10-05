# ADR 0022 — Human control

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #5,27,31 supporting.

## Context

Prompt injection and valid agent grants must not authorize irreversible user actions.

## Decision

Human-only draft acceptance, main undo, settings and trusted-mode controls. Final agent export requires in-app confirmation by default. Brief §45 retains an optional per-project trusted mode, off by default and shown with a visible badge: it skips confirmation only for `render_final` writing a new file into that project's `exports/` folder. It never permits overwriting an existing file, never skips draft acceptance and never authorizes another destructive or irreversible operation. Agent mutations remain owned drafts with server-enforced budgets and cancelled-task rejection.

## Alternatives

- **Caller-supplied actor claims:** rejected because the approach allows an agent to impersonate a human or system actor.
- **Direct agent main edits:** rejected because the approach bypasses draft review and strict acceptance.

## Consequences

Defense at registry and CommandBus. Phase 2 agent import goes only through approved import roots and an in-app human picker ([MCP_DESIGN §5.7](../MCP_DESIGN.md)).

## Overturned-by-spike

SP-10 forged actor, ownership and cancellation tests; SP-11 draft review and default export confirmation, plus trusted-mode scope, badge, collision and out-of-root rejection tests.

Evidence: [Claude response, C17/C19](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

