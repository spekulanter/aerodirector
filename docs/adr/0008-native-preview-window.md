# ADR 0008 — Preview surface

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #17.

## Context

WebView presentation cannot be assumed to meet native timing/color and z-order needs.

## Decision

Use UI-owned child HWND above sibling WebView2, no focus activation, semantic mouse forwarding/MoveFocus, generation-tagged CSS-to-physical geometry and modal freeze/hide/restore.

## Alternatives

Browser raw-frame uploads; transparent layering; standalone monitor as first choice.

## Consequences

Test DPI/zoom, keyboard, menus/modals and device lifecycle on actual Tauri window.

## Overturned-by-spike

SP-04 failure → separate owned monitor with owner UX approval; transparent layering separately timeboxed.

Evidence: [Claude response, C09](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

