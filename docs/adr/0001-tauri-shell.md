# ADR 0001 — Platform/shell

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #1.

## Context

Windows needs a desktop UI and native engine integration.

## Decision

Use Windows 11 x64, Tauri 2 and React/TypeScript; WebView2 presents controls while a native surface presents video.

## Alternatives

Electron; pure WebView video; Qt.

## Consequences

Keep shell IPC thin, typed and capability-scoped. SP-04 changes monitor form, not the shell.

## Overturned-by-spike

SP-01 packaging must pass; SP-04 cannot overturn shell choice.

Evidence: [Claude response, C22](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

