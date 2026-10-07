# ADR 0010 — FFmpeg packaging

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #32.

## Context

Mixed FFmpeg ABIs and ambient DLL search can break rendering and license obligations.

## Decision

One pinned shared artifact set: headers/import libs/DLLs/EXEs, source/build/license manifest and SHA-256. Runtime libav checks; DLLs beside app, replaceable; later loads application dir + System32; sidecars absolute path.

## Alternatives

- **Media Foundation as the entire media engine:** rejected because it ties codec availability to Windows components, including HEVC extension dependencies, and does not replace the required demux, metadata and controlled worker pipeline; validated MF encoding through FFmpeg remains supported.
- **GStreamer/GES as the initial engine:** rejected because it adds a plugin and deployment surface and another timeline abstraction before the fixed workload proves that the smaller FFmpeg adapter is insufficient; CK-1 may reopen it on identical tests.
- **Mixing system EXEs with other DLL builds:** rejected because it can mismatch ABI, configuration and license obligations.
- **Protected nonreplaceable libraries:** rejected because it conflicts with the audited LGPL replacement contract.
- **PATH lookup:** rejected because it can launch an unintended or incompatible binary.

## Consequences

ffmpeg-next/raw FFI stay inside aero-media. Proposed 9.x versions require verification; native software/D3D11VA decode does not assume HEVC extension.

## Overturned-by-spike

SP-01/SP-02 ABI/install/license tests; missing artifact → coherent own build.

Evidence: [Claude response, C24](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

