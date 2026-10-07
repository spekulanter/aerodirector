# ADR 0015 — DJI metadata

Status: accepted planning decision; runtime gates pending. Decision-table coverage: proposal §7; #4 supporting.

## Context

DJI metadata varies across models/firmware and cannot be guessed from filenames alone.

## Decision

Static pure extractors emit claims with confidence/provenance; parse SRT/djmd, combine stream tags/model defaults and user override. Q3 defines must-support coverage.

## Alternatives

- **A single heuristic reported as fact:** rejected because it hides uncertainty across model and firmware variants.
- **Runtime plugins with unrestricted execution:** rejected because the approach adds untrusted execution to metadata ingest.

## Consequences

Keep pure metadata parsing fuzzable in `aero-dji`; `aero-media` owns probing and FFmpeg adapters, while `aero-platform` launches processes. Store raw and registered `RecordedTelemetry` with provenance in Registry; `DerivedTelemetry` computations belong to Derived; audit schema/source licensing separately from runtime code; private corpus stays private.

## Overturned-by-spike

SP-08 100% populated metadata/model coverage and ten-minute family fuzz; must-support gap blocks V1.

Evidence: [Claude response, C22/C23](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

