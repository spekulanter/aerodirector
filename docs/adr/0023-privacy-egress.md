# ADR 0023 — Privacy

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #30.

## Context

Resources and metadata leak as readily as image tool responses.

## Decision

Gate every returned read/resource payload by consent/budget/size/ledger, Ask/Always/Never. Minimize GPS, omit home/serial/directories. Logs retain digests; diagnostics use allow-listed sanitized schema.

## Alternatives

Image-tool-only gate; file URLs; raw DB/log diagnostics by default.

## Consequences

Persist consent/budgets across reconnect; opt-in debug redaction/24 h retention; external CLI tools outside app boundary.

## Overturned-by-spike

SP-10 seeded secrets/paths/GPS and resource-read tests.

Evidence: [Claude response, C20](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

