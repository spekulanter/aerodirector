# ADR 0006 — Source protection

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #25.

## Context

Path allow-lists cannot stop hardlink/reparse races or decoder writes.

## Decision

Low-IL worker no-write-up plus parent OutputCapability: handle-relative create-new, protected source identity set, no-replace handle rename and indexed identity-checked deletion. Protect originals/sidecars inside allowed roots too.

## Alternatives

String-only canonicalization/fs guard; unrestricted child file writes; CI grep as enforcement.

## Consequences

Inherited input/output handles for native workers; FFmpeg path jobs use low staging and before/after source checks. Human overwrite requires explicit identity-checked flow.

## Overturned-by-spike

SP-10 hardlink/junction/source-write/finalization tests. Medium-IL GPU fallback has disclosed weaker boundary.

Evidence: [Claude response, C18](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

