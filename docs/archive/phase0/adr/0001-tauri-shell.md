# ADR 0001 — Platform/shell

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #1.

## Context

Windows needs a desktop UI and native engine integration.

## Decision

Use Windows 11 x64, Tauri 2 and React/TypeScript; WebView2 presents controls while a native surface presents video.

## Alternatives

- **Electron:** rejected because it adds a bundled Chromium/Node runtime and IPC surface without resolving native video presentation.
- **Pure WebView video:** rejected because it does not provide authoritative frame timing or the required native compositor path.
- **Qt:** rejected because it introduces a different UI stack and deployment model without a demonstrated benefit over the accepted Rust and React shell.

## Consequences

Keep shell IPC thin, typed and capability-scoped. SP-04 changes monitor form, not the shell.

## Overturned-by-spike

SP-01 packaging must pass; SP-04 cannot overturn shell choice.

Evidence: [Claude response, C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

