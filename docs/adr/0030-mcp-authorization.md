# ADR 0030 — MCP authorization

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #27.

## Context

Pipe ACLs identify OS peers, not authorized agents or projects.

## Decision

256-bit revocable hashed grants, per-project approval, immutable connection binding, server-constructed actor and owned tasks/drafts/jobs. V1 `task_start` creates tasks, while `task_get` resumes durable budgets and consent. Default per-task grant ceilings are 240 calls, 64 images, 6 previews, 800 mutations and 30 minutes; only the human raises budgets. Task-type allow-lists return `TOOL_NOT_IN_TASK_TYPE` for excluded tools. Focus never routes project.

## Alternatives

- **Caller user or system claims:** rejected because the approach permits impersonation.
- **Pipe ACL as sole permission:** rejected because it identifies an OS peer rather than an authorized grant, project and task.
- **Implicit current project:** rejected because it can silently retarget work on focus changes.

## Consequences

Same-user CLI config token theft is out of scope; human controls remain unavailable to MCP; budgets survive reconnect.

## Overturned-by-spike

SP-10/SP-11 cross-user/grant/project/focus/cancel/revoke tests.

Evidence: [Claude response, C17](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

