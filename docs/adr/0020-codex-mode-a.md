# ADR 0020 — Codex integration

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #31 supporting.

## Context

Installed login status and experimental app-server are distinct from a policy/production guarantee.

## Decision

Mode A + assisted interactive Codex. Check selected binary/version and login status exit+stderr auth method; no credential access. Defer exec/app-server integration; SIWC only under Q1/eligibility.

## Alternatives

Exit 0 as ChatGPT proof; copied tokens; headless Labs adapter.

## Consequences

Use generated mcp add/TOML setup, durable jobs/receipts; status does not establish quota/inference. Internal chatgptAuthTokens variant excluded.

## Overturned-by-spike

SP-11 Windows/WSL real clients; later app-server/SIWC support and policy re-verification.

Evidence: [Claude response, C21](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

