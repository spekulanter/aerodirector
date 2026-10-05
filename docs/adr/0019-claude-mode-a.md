# ADR 0019 — Claude integration

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #31 supporting.

## Context

CLI mechanics do not establish authorization for app-driven subscription inference.

## Decision

User's interactive Claude Code connects through Mode A + assisted launch; use documented auth status, never token files. Windows and WSL are separate environments.

## Alternatives

- **Headless claude -p or a Mode B toggle in MVP:** rejected because it lacks the required written vendor clearance for app-driven subscription inference.
- **Requiring an API key for the external subscription client:** rejected because it prevents the accepted user-owned Mode A workflow.

## Consequences

External session controls its own tools; all AeroDirector edits remain draft-only. Chat UI either assists external launch or waits for API-key Phase 3.

## Overturned-by-spike

SP-11 both environments; Mode B only after written Anthropic clearance and owner stance.

Evidence: [Claude response, C21](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

