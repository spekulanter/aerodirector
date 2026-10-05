# ADR 0020 — Codex integration

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #31 supporting.

## Context

Installed login status and experimental app-server are distinct from a policy/production guarantee.

## Decision

Mode A + assisted interactive Codex. Check selected binary/version and login status exit+stderr auth method; no credential access. Defer exec/app-server integration; SIWC only under Q1/eligibility.

## Alternatives

- **Exit 0 as proof of ChatGPT authentication:** rejected because it does not distinguish API-key authentication or successful inference.
- **Copied provider tokens:** rejected because it violates the credential boundary.
- **Headless Mode B adapter:** rejected because it lacks the required policy clearance and is outside MVP.

## Consequences

Installed Codex 0.160.0 help on 2026-10-05 confirms `codex mcp-server` was removed; `codex mcp` remains client registration. Use generated mcp add/TOML setup with interactive `required = false` by default; `true` is allowed only when the packaged shim's full offline catalog is guaranteed by SP-11, so app downtime does not block the user's CLI. Use durable jobs/receipts; status does not establish quota/inference. Internal chatgptAuthTokens variant excluded.

## Overturned-by-spike

SP-11 Windows/WSL real clients; later app-server/SIWC support and policy re-verification.

Evidence: [Claude response, C21](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

