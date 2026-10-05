# ADR 0042 — Untrusted decode / Low-integrity workers

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #24.

## Context

Malformed originals, LRF and imported audio cannot be treated as trustworthy merely because the user selected them.

## Decision

Decode only verified app-generated proxies in-process. All user-supplied media parsing/decode runs in Low-IL workers under Job Objects, with low-labeled output staging. AppContainer/no-network frame-worker isolation is a stretch experiment.

## Alternatives

- **In-process originals until a crash is observed:** rejected because it exposes the host to untrusted parsing before containment.
- **Job Object alone as a sandbox:** rejected because it bounds process lifetime and resources without a source-write boundary.
- **Fresh process for every still:** rejected because it adds interactive startup cost instead of a bounded persistent frame worker.

## Consequences

Low IL supplies no-write-up for higher-integrity files, not read/network isolation. A compromised same-user process and shared GPU resets remain outside containment. SP-10 may select the disclosed medium-IL GPU worker fallback with handle-only inputs; that has a weaker OS write boundary. Low-labeled sources need validated protection/rejection before making a no-write guarantee.

## Overturned-by-spike

SP-10 tests Low-IL D3D11/D3D12/NVENC/QSV and access-denied source writes; SP-05 measures shared-memory decode and persistent worker recovery. Missing hardware is unverified, not a passed restriction.

Evidence: [C16](../proposal/CLAUDE_RESPONSE.md#c16--major--malformed-mediashader-boundary--accept-modified-stronger-than-proposed), [security](../SECURITY.md#threat-model), [worker scheduling ADR](0011-workers-and-scheduler.md).
