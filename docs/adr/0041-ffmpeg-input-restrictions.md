# ADR 0041 — FFmpeg inputs

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #26.

## Context

A media filename or playlist can select an unexpected protocol or open additional files. Probe is as exposed as decode.

## Decision

Use typed argv/custom AVIO and explicit format selection. Allow file protocol only, pipe only for app-owned pipes; video/LRF demuxers mov/mp4/m4a/3gp/3g2/mj2 and music mp3/wav/flac/aac/ogg. Reject manifest/playlist demuxers including concat/hls/dash/image2/tee. Apply the same boundary during probing.

## Alternatives

Automatic unrestricted demuxer selection; agent-created filtergraphs/argv; path-prefix escaping as sole protection.

## Consequences

Tool inputs are IDs and typed settings. User metadata/paths stay inert; source handles and generation checks remain required even with protocol restrictions.

## Overturned-by-spike

SP-10 must reject a manifest referring to unapproved files. Any expanded support needs an explicit allow-list decision and passing hostile-input tests.

Evidence: [C16 I-4](../proposal/CLAUDE_RESPONSE.md#c16--major--malformed-mediashader-boundary--accept-modified-stronger-than-proposed), [security](../SECURITY.md#paths-filenames-and-injection).
