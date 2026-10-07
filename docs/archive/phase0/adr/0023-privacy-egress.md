# ADR 0023 — Privacy

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #30.

## Context

Resources and metadata leak as readily as image tool responses.

## Decision

Gate metadata and pixels independently; every returned read/resource payload passes its channel's consent, budget, size and ledger under Ask/Always/Never. Ask defaults to once per task; persist that decision with the task so reconnect never resets it. Minimize GPS, omit home/serial/directories. Logs retain digests; diagnostics use allow-listed sanitized schema.

## Alternatives

- **Image-tool-only egress gates:** rejected because the approach leaves metadata and resource reads able to leak.
- **Local file URLs:** rejected because the approach exposes arbitrary local paths and bypasses read-time authorization.
- **Raw database or log diagnostics by default:** rejected because it can disclose secrets, paths and precise telemetry.

## Consequences

Persist consent/budgets across reconnect; opt-in debug redaction/24 h retention; external CLI tools outside app boundary.

## Overturned-by-spike

SP-10 seeded secrets/paths/GPS and resource-read tests.

Evidence: [Claude response, C20](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

