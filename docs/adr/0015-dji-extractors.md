# ADR 0015 — DJI metadata

Status: accepted planning decision; runtime gates pending. Decision-table coverage: proposal §7; #4 supporting.

## Context

DJI metadata varies across models/firmware and cannot be guessed from filenames alone.

## Decision

Static pure extractors emit claims with confidence/provenance; parse SRT/djmd, combine stream tags/model defaults and user override. Q3 defines must-support coverage.

## Alternatives

Single heuristic as fact; runtime plugins with unrestricted execution.

## Consequences

Keep metadata parsing fuzzable in aero-dji; audit schema/source licensing separately from runtime code; private corpus stays private.

## Overturned-by-spike

SP-08 100% populated metadata/model coverage and ten-minute family fuzz; must-support gap blocks V1.

Evidence: [Claude response, C22/C23](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

