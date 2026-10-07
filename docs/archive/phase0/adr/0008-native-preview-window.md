# ADR 0008 — Preview surface

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #17.

## Context

WebView presentation cannot be assumed to meet native timing/color and z-order needs.

## Decision

Use UI-owned child HWND above sibling WebView2, no focus activation, semantic mouse forwarding/MoveFocus, generation-tagged CSS-to-physical geometry and modal freeze/hide/restore.

## Alternatives

- **WebView/WebCodecs presentation:** rejected because it does not give the editor authoritative frame selection and presentation; HEVC availability also depends on the Windows HEVC Video Extension.
- **Browser raw-frame uploads:** rejected because the approach adds copying and browser scheduling without proving native timing and color gates.
- **libmpv:** rejected because it is a player rather than a timeline compositor and uses GPL licensing by default; it remains a last-resort investigation requiring an explicit licensing and architecture decision.
- **Transparent layering:** rejected because it has unproven z-order, performance and modal behavior; it is only a separately timeboxed fallback experiment.
- **Standalone monitor as the first choice:** rejected because it breaks the integrated editor layout before the child HWND approach is tested; it remains the SP-04 fallback with owner UX approval.

## Consequences

Test DPI/zoom, keyboard, menus/modals and device lifecycle on actual Tauri window.

## Overturned-by-spike

SP-04 failure → separate owned monitor with owner UX approval; transparent layering separately timeboxed.

Evidence: [Claude response, C09](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

