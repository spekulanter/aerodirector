# ADR 0010 — FFmpeg packaging

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #32.

## Context

Mixed FFmpeg ABIs and ambient DLL search can break rendering and license obligations.

## Decision

One pinned shared artifact set: headers/import libs/DLLs/EXEs, source/build/license manifest and SHA-256. Runtime libav checks; DLLs beside app, replaceable; later loads application dir + System32; sidecars absolute path.

## Alternatives

Mixing system EXEs with other DLL builds; protected nonreplaceable libraries; PATH lookup.

## Consequences

ffmpeg-next/raw FFI stay inside aero-media. Proposed 9.x versions require verification; native software/D3D11VA decode does not assume HEVC extension.

## Overturned-by-spike

SP-01/SP-02 ABI/install/license tests; missing artifact → coherent own build.

Evidence: [Claude response, C24](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

