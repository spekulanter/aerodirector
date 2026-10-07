# ADR 0018 — MCP transport

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #28.

## Context

External Windows/WSL clients need stable setup without assuming shared localhost networking.

## Decision

MCP stdio shim → authenticated per-instance named pipe; logon-SID DACL, first-instance, same-session and server-image/publisher verification; no impersonation. HTTP opt-in only if needed and reachability proven.

## Alternatives

- **Unauthenticated named pipe:** rejected because it permits local impersonation and squatting.
- **Default fixed HTTP port:** rejected because it adds network exposure and assumes Windows/WSL reachability.
- **Focus-routed instance:** rejected because it can silently retarget a project during agent work.

## Consequences

One shim/session per connection, generated catalog. Stdio stdout protocol only. Grants authorize beyond pipe ACLs.

## Overturned-by-spike

SP-10 pipe squatter/logon SID; SP-11 Windows/WSL/protocol matrix; needed mirrored HTTP alternative must pass.

Evidence: [Claude response, C17/C19/C21](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

