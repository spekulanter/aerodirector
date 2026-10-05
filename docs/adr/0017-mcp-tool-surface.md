# ADR 0017 — Tool surface

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #29.

## Context

Agents need explicit handles and a compact coherent mutation API.

## Decision

One registry and the canonical MCP_DESIGN catalog. V1 includes `task_start`, `task_get`, `render_list_presets` with `prs_` IDs and `job_status`, `job_wait`, `job_cancel`. Only `task_start` creates a task; task-budgeted tools require `task_id`. V2 `timeline_apply` accepts 1–50 typed Commands atomically, with request and draft handles and `expected_rev`. Image tools return inline within five seconds or a `job_id`; `job_wait` ≤45 s. No raw Ops or shell tools. Generated static offline catalog.

## Alternatives

- **Separate agent editing logic:** rejected because it diverges from the Command layer.
- **Implicit current draft:** rejected because it can target the wrong client or task.
- **Dynamic offline placeholder catalog:** rejected because it changes tool schemas when the app is unavailable.

## Consequences

Catalog hash handshake; offline APP_NOT_RUNNING; per-connection bounded IDs/frames. `draft_create` requires an existing `task_id` and returns a new `draft_id`. V2 `preview_render` returns a contact sheet, lint and a user-openable `preview_id`; its MP4 is not MCP-readable. Phase 2 imports use `media_list_import_roots`, `media_request_import` and `media_import{selection_id}`, never paths. Canonical policy errors include `TOOL_NOT_IN_TASK_TYPE`, `LINT_UNRESOLVED` and `SELECTION_PENDING`.

## Overturned-by-spike

SP-11 real-client A/B: sugar only ≥10 percentage-point success gain; SP-10 authorization remains mandatory.

Evidence: [Claude response, C19](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

