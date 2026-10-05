# ADR 0019 — Claude integration

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #31 supporting.

## Context

CLI mechanics do not establish authorization for app-driven subscription inference.

## Decision

User's interactive Claude Code connects through Mode A + assisted launch; use documented auth status, never token files. Windows and WSL are separate environments.

## Alternatives

Headless claude -p or Labs Mode B in MVP; API key required for external subscription client.

## Consequences

External session controls its own tools; all AeroDirector edits remain draft-only. Chat UI either assists external launch or waits for API-key Phase 3.

## Overturned-by-spike

SP-11 both environments; Mode B only after written Anthropic clearance and owner stance.

Evidence: [Claude response, C21](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

