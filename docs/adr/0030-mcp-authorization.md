# ADR 0030 — MCP authorization

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #27.

## Context

Pipe ACLs identify OS peers, not authorized agents or projects.

## Decision

256-bit revocable hashed grants, per-project approval, immutable connection binding, server-constructed actor and owned tasks/drafts/jobs. Focus never routes project.

## Alternatives

Caller user/system claims; pipe ACL as sole permission; implicit current project.

## Consequences

Same-user CLI config token theft is out of scope; human controls remain unavailable to MCP; budgets survive reconnect.

## Overturned-by-spike

SP-10/SP-11 cross-user/grant/project/focus/cancel/revoke tests.

Evidence: [Claude response, C17](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md). Implementation details: [architecture](../ARCHITECTURE.md), [engine](../VIDEO_ENGINE.md), [project format](../PROJECT_FORMAT.md), [security](../SECURITY.md), [roadmap](../ROADMAP.md).

