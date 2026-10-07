# ADR 0026 — Licensing default

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #33.

## Context

Product license/business model is owner Q1; codec promises cannot assume GPL shipping rights.

## Decision

License-neutral docs. Default audited LGPL-compatible shared FFmpeg; no linked GPL/AGPL/non-commercial dependencies. GPL/x264/x265 profile and SIWC are Q1/eligibility-gated options.

## Alternatives

- **Implicit proprietary or open-source product licensing:** rejected because it preempts owner Q1.
- **A runtime GPL checkbox:** rejected because it cannot substitute for a separately audited distribution profile.
- **The installed GPL probe build as a release artifact:** rejected because it does not meet the default audited LGPL profile.

## Consequences

Maintain per-artifact sources/config/notices/replacement record; patent/codec distribution audit remains explicit, not inferred from library label.

## Overturned-by-spike

Owner Q1; SP-02 artifact/DNxHR/OpenH264 audit; license changes require decision update.

Evidence: [Claude response, C12/C24 + Ruling 5](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

