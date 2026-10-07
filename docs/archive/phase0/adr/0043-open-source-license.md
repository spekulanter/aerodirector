# ADR 0043 — Open-source licence and build profiles

Status: accepted owner decision (Q1), 2026-10-05. Licence identifier is a
Polly default the owner may still change before the first public release.

## Context

Q1 asked for the licence and business model. The owner answered:
**open source**. That decides three things the plan had left open: whether
GPL codecs (x264, x265) may ship, whether a software HEVC/Main10 export
fallback exists, and eligibility for "Sign in with ChatGPT" (open-source and
personal local apps qualify without a waitlist; see
[research](../research/ai-cli-mcp.md)).

## Decision

- AeroDirector source code is licensed **Apache-2.0**. It is permissive, has
  an explicit patent grant and is compatible with GPLv3, so it can be combined
  with GPL components in a GPL build.
- Two build profiles:
  - **`lgpl` (default, distributed installer):** audited LGPL FFmpeg as already
    planned. Software H.264 through `h264_mf`; HEVC/Main10 only on validated
    hardware routes.
  - **`gpl` (optional):** FFmpeg with x264 and x265, giving a guaranteed
    software HEVC 10-bit export. A binary built this way is distributed under
    GPLv3 as a whole. Whether official releases also offer this profile is
    decided after SP-02 and a codec-patent review (GPL compliance does not
    grant H.264/HEVC patent licences).
- Every dependency must be OSI-approved and compatible with Apache-2.0 for the
  `lgpl` profile, or with GPLv3 for the `gpl` profile. AGPL and non-commercial
  licences stay excluded.
- "Sign in with ChatGPT" for open-source apps becomes eligible in principle.
  It is still a Phase 3 item and still subject to the vendor's terms.

## Alternatives

- **GPL-3.0 for the whole project:** rejected as the default because it gives
  nothing the optional `gpl` profile does not, and it closes future licensing
  options for contributors' code.
- **MIT:** rejected because it lacks Apache-2.0's explicit patent grant, which
  matters in a codec-heavy project.
- **Keep the question open:** rejected; the owner answered Q1.

## Consequences

`LICENSE` (Apache-2.0) and `NOTICE` are added to the repository. SP-02 adds a
`gpl` profile build and measures x265 software export alongside the `lgpl`
baseline. The C12 software-HEVC gap is closed for the `gpl` profile only.
Third-party notices are generated per profile.

## Overturned-by-spike

Owner change of licence; SP-02 results or patent review may limit which
profile official releases ship.

Evidence: owner answer to Q1 (2026-10-05), [Polly rulings](../proposal/POLLY_SYNTHESIS.md), [ADR 0010](0010-ffmpeg-artifact.md).
