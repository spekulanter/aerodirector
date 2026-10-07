# ADR 0021 — Environment abstraction

Status: accepted planning decision; runtime gates pending. Decision-table coverage: proposal §10; #31 supporting.

## Context

Windows and WSL differ in executable identity, paths, auth and process ownership.

## Decision

Use ExecEnv, PathMapper and typed native launch helpers; Windows-native editor paths, selected distro/user and verified interop shim mapping. Only assisted interactive launch is MVP.

## Alternatives

- **Hardcoded mount roots:** rejected because it fails with custom WSL automount configuration.
- **Silently switching CLI environment:** rejected because it can select the wrong executable, authentication or project context.
- **Shell-string launch:** rejected because it permits command injection.
- **An MVP WSL supervisor:** rejected because it adds deferred headless process ownership before policy authorization.

## Consequences

No full headless provider/session/supervisor machinery before policy conditions. App-owned cwd reduces project-local hooks only.

## Overturned-by-spike

SP-01 native workflow / SP-10 logon SID / SP-11 path and transport cases; Mode-B cleanup later.

Evidence: [Claude response, C21/C25](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

