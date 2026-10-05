# ADR 0027 — Custom shaders / Effects

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #37.

## Context

Projects need stable effect math while advanced custom code is deferred.

## Decision

Versioned validated node registry/math specs; v1 single-input chain with `aero.transform@1`, `aero.crop@1`, `aero.opacity@1`, `aero.blur@1`, `aero.sharpen@1` and `aero.vignette@1`, alongside the color and input-transform nodes. Backend shader language follows SP-03. Custom shaders Phase 5 with fixed entry/static bounds/no recursion/sample-dispatch-GPU budgets and disable-after-device-loss.

## Alternatives

- **Arbitrary shader execution in MVP:** rejected because it adds unproven execution and GPU resource risks.
- **A WGSL requirement overriding a failed renderer gate:** rejected because it prioritizes a language preference over correctness and performance.

## Consequences

Reserve graph extensibility without promising unsupported v1 nodes; custom WGSL is Ruling 1 tie-break rationale only.

## Overturned-by-spike

SP-03 chooses backend; Phase 5 needs independent sandbox/performance tests.

Evidence: [Claude response, C16/C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

