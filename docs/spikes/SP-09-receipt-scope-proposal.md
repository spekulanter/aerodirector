# SP-09 G2 receipt scope proposal

**Status: proposal for review, docs only.** Nothing here is implemented, measured or passed. No accepted ADR or other design document is changed. Written against `main` `f9aaf309657e14bb58dbae9c9c067b289cbd8ad6`.

## 0. Inspected, unmerged references

Both pull requests are **open and not merged**. Nothing in this repository's `main` contains them. A claim about their code is only as good as the SHA below.

| Ref | PR | Inspected head | What it supplies |
|---|---|---|---|
| PR9 | [#9](https://github.com/spekulanter/aerodirector/pull/9) `spike/sp-09-receipt-policy` | `0d7f0c810afbcd5f06256364ad91fb9ce1431345` | `crates/aero-core/src/receipts.rs`, `tests/receipts.rs`. Cited as `PR9:path:line`. |
| PR11 | [#11](https://github.com/spekulanter/aerodirector/pull/11) `polly/sp09-durability-design` | `cb8d61b5894cc030273d2c52a039fab3333d75c0` | `docs/spikes/SP-09-durability-design.md`. Cited as `PR11 §n`. |

If either head moves, re-verify the line numbers.

Labels: **[A]** accepted, with source on `main`; **[P]** this proposal; **[U]** unresolved; **[D]** needs a decision because it would amend an accepted contract.

## 1. Accepted contract (what this proposal must not change)

- **[A] Per-grant bootstrap.** V1 `task_start` creates only a task and its receipt, atomically, in a per-grant namespace. Its `request_id` is unique per grant. [ADR 0031:11](../adr/0031-mutation-receipts.md), [MCP_DESIGN §2.3a:65](../MCP_DESIGN.md#23a-tasks-v1), [PROJECT_FORMAT:138](../PROJECT_FORMAT.md#mutation-receipts-and-durable-jobs).
- **[A] Human-assisted task start.** The human UI may also create a task under a chosen grant for assisted launch or *Continue in…*. [PROJECT_FORMAT:138](../PROJECT_FORMAT.md#mutation-receipts-and-durable-jobs), [DECISIONS:89](../DECISIONS.md), [AI_DIRECTOR §7:169](../AI_DIRECTOR.md).
- **[A] Per-task `draft_create`.** It requires an existing `task_id`, atomically creates only its owned draft and a per-task receipt, and returns `{draft_id, base_rev, rev:0}`. `base_rev` is optional and defaults to main head. [ADR 0031:11](../adr/0031-mutation-receipts.md), [MCP_DESIGN §5.5:163](../MCP_DESIGN.md#55-mutation-drafts-only), [DECISIONS:63](../DECISIONS.md).
- **[A] Order.** Authorization, including revocation, comes first. A same-digest receipt returns before revision and other preconditions. A different digest returns `REQUEST_ID_REUSED`. [ADR 0031:11](../adr/0031-mutation-receipts.md), [MCP_DESIGN §2.4:74-77](../MCP_DESIGN.md#24-idempotency-c03), [PR11 §1](#0-inspected-unmerged-references).
- **[A] Ownership and actor.** The server constructs the actor; MCP can never act as `user` or `system`; drafts and tasks are owned. [ADR 0030:11](../adr/0030-mcp-authorization.md), [MCP_DESIGN §2.3:50-58](../MCP_DESIGN.md#23-actor-and-ownership-g-3-g-4), [ADR 0022:11](../adr/0022-human-control.md).
- **[A] UI uses the same receipt path with minted IDs.** [PROJECT_FORMAT:138](../PROJECT_FORMAT.md#mutation-receipts-and-durable-jobs), [ADR 0031:20](../adr/0031-mutation-receipts.md).
- **[A] No AI grant for the standalone human UI.** Human editing and task-less use exist without any agent. This proposal must keep it so: no human main edit may require a grant, task or agent connection.

## 2. What the pure layer actually has (PR9 `0d7f0c8`, not merged)

- `Namespace::{Bootstrap{project,grant}, Task{project,grant,task}}` (`PR9:receipts.rs:98-108`). **Every namespace carries a `GrantId`.** There is no human namespace.
- `Input::{TaskStart, TimelineApply}` (`PR9:receipts.rs:122-133`). **No `draft_create`.** `task_start` resolves an omitted `task_type` to `FootageSearch` before hashing (`PR9:receipts.rs:189-205`), which is safe because that default is a constant.
- `lookup_after_authorization` has no actor, authority or current revision (`PR9:receipts.rs:378-398`). Namespace IDs "confer no authorization" (`PR9:receipts.rs:95`).
- Restore checks version, digest and effect shape (`PR9:receipts.rs:315-347`). `Input`, `SavedEffect` and `Namespace` are serde-tagged with `deny_unknown_fields`.
- `RECEIPT_VERSION = DIGEST_VERSION = 1` (`PR9:receipts.rs:17-18`). The digest golden is `PR9:tests/receipts.rs:293-296`.
- On `main`, `Branch::create_draft(&self, id) -> Draft` is infallible and head-only: `base_rev: self.head()` ([history.rs:469-485](../../crates/aero-core/src/history.rs)).

PR11 §2 already lists the missing human/UI namespace and `draft_create` input as gap **G2** ("needs an owner or ADR decision"). This document splits G2 so the small part can proceed.

## 3. Proposal A: pure `draft_create` slice [P]

Smallest slice that is meaningful without any human-main namespace, actor type or store.

**Input.** `Input::DraftCreate { title, intent, base_rev: Option<Rev> }`, valid only in `Namespace::Task`. Anything else is `OperationNamespaceMismatch`.

- **`base_rev` stays unresolved in the digest.** `None` and `Some(n)` hash differently. This differs from `task_type` on purpose: the default (main head) changes over time, so resolving it before hashing would turn a legitimate retry after main moved into `REQUEST_ID_REUSED`.
- `title` is bounded like `task_start` (≤256 scalar values, no controls), not trimmed. **[U]** No accepted document bounds `intent`; the `draft_create` row only names the field. **[P]** a length bound and control-character rule, chosen with the constructor as a routine encoding detail.
- Revision encoded as the existing canonical decimal string; `Option` uses an adapter that rejects non-canonical text.

**Saved effect.** `SavedEffect::DraftCreated { draft, base_rev, rev, snapshot_hash }`, where `base_rev` is the **resolved** value and `rev` is `0`. Caller supplies the `DraftId`; construction allocates nothing.

**Restore invariants.**
- request `Some(n)` ⇒ effect `base_rev == n` (explicit-revision consistency);
- request `None` ⇒ any effect `base_rev` is accepted structurally (the resolved head cannot be recomputed from the request);
- effect `rev == 0` always;
- effect `draft` is the one stored with the receipt; namespace must be `Task`.

**Pure resolver, no store.** `resolve_base_rev(requested: Option<Rev>, head: Rev)`:
- `None` ⇒ `head`;
- `Some(n)` with `n == head` ⇒ `n`;
- `Some(n)` with `n != head` ⇒ typed `BaseRevUnavailable { requested, head }`.

**The last case is a limitation, not a contract.** Current `create_draft` can only branch from the live head. [MCP_DESIGN:163](../MCP_DESIGN.md#55-mutation-drafts-only) accepts an explicit `base_rev`, and nothing accepted forbids an older one. The pure layer must say "not supported yet", never "invalid forever". Any later support (historical snapshot reconstruction) is separate work. Which public error code this surfaces as is a routine mapping to choose from the closed enum ([MCP_DESIGN §9:281-292](../MCP_DESIGN.md#9-error-model)); it must not be `STALE_REVISION` by default, since the contract defines that for `expected_rev`. No receipt is written on this failure ([PR11 §3 step 3](#0-inspected-unmerged-references)).

**Out of this slice:** human namespace, actor kinds, authorization, store, budgets, task-type classification, `Continue in…`.

### Digest and format compatibility

- **Existing goldens stay byte-identical.** Adding an enum variant does not change how `TaskStart` or `TimelineApply` serialize. The unchanged `PR9:tests/receipts.rs:293-296` golden must still pass, and any new-format golden is a separate fixture; old goldens are never regenerated.
- **Old-reader limit [fact about PR9 as written].** `Receipt` deserializes through `RecordWire`, whose `request` and `effect` fields are tagged enums with `deny_unknown_fields`. A new `operation`, `kind` or `namespace` tag therefore fails in serde **before** `Receipt::try_from` runs its `receipt_version` check (`PR9:receipts.rs:315-347`). Bumping `receipt_version` cannot make an already-shipped reader return `UnsupportedVersion` for such a record. This proposal asserts no old-reader behavior beyond "fails to deserialize"; with [PR11 §3 step 2](#0-inspected-unmerged-references), a store built on that reader would report `StoreCorrupt`. Whether any reader ships before this is settled is **[U]**: no receipt store exists on `main`, so no rows are persisted today.
- **[P] Future outer version dispatch (new readers only).** Before a store release, restore should first read a small versioned envelope (`receipt_version` and nothing else, ignoring unknown fields), then dispatch to the body deserializer for that version. A reader then returns typed `UnsupportedVersion` for any newer version, and records written under a given version use only that version's variants. This protects readers built after the change; it does not change readers built before it.
- **[P] Versions.** New-variant records are written under a new `receipt_version`; v1 records keep their bytes. `DIGEST_VERSION` stays 1 for inputs whose canonical bytes are unchanged. Re-hashing existing inputs under a new digest version is out of scope: an accepted successful receipt must stay replayable after restart and must never become `RequestIdReused` because its digest was recomputed under different rules. If a digest rule ever changes, it needs an explicit migration that keeps the stored v1 digest authoritative for v1 records and a decision recorded for that change.
- These are format choices for the slice author and reviewer, not an owner gate, unless a change alters an accepted persisted shape.

## 4. Proposal B: human operations and actor ordering [P/D]

Not part of the small slice. Dependencies are listed so the slice does not assume them.

### 4.1 Human-created task under a chosen grant (assisted launch, *Continue in…*)

- **[A]** The task lives under the chosen client's grant; the new agent owns it ([AI_DIRECTOR §7:169](../AI_DIRECTOR.md)).
- **[P]** A distinct operation tag, e.g. `human_task_start`, so a human-created task and an agent `task_start` with the same `request_id` in the same per-grant bootstrap namespace produce different digests and yield `REQUEST_ID_REUSED` instead of silently replaying one as the other.
- **Identity threat analysis (nuanced).**
  - The tag is part of the digest. It therefore stops *accidental or ID-collision aliasing*. It does **not** prove who minted the request: the digest records what was asked, not who was allowed to ask.
  - A malicious agent that can submit a request carrying the `human_task_start` tag would get the same digest as the UI. Only the **authorizer** can prevent that, by binding operation to the server-constructed actor kind ([ADR 0030:11](../adr/0030-mcp-authorization.md), [MCP_DESIGN §2.3:52-53](../MCP_DESIGN.md#23-actor-and-ownership-g-3-g-4)) and by the MCP registry never exposing the operation ([ADR 0022:11](../adr/0022-human-control.md)).
  - The current pure layer enforces **neither**. `Request` constructors are public to any caller in the crate's consumers, and `lookup_after_authorization` takes no actor. This document does not claim origin isolation exists in the pure layer.
  - Squatting remains possible within a shared bootstrap key space: an agent could pre-consume a `request_id` the UI would later mint (a denial, not a forgery). Mitigations to choose between: UI IDs drawn from a space an agent cannot hit by construction (random, long), or a separate human bootstrap namespace key (below). [PR11 §3 step 1](#0-inspected-unmerged-references) already proposes an `Authorized<Request>` witness minted only by an authorization module; that is where origin must be enforced.
- *Continue in…* creates a task **and** a copied draft and marks the old draft superseded. **[U]** The accepted text does not say whether this is one atomic transaction or a sequence of receipts. **[P]** One transaction with one receipt, since a partially applied hand-off is worse than a retry. Needs confirmation.

### 4.2 Human main-branch edits (edit, undo, redo, accept)

- **[A]** They use the same receipt path with minted IDs ([PROJECT_FORMAT:138](../PROJECT_FORMAT.md#mutation-receipts-and-durable-jobs)); accept is strict ([ADR 0004:11](../adr/0004-strict-draft-accept.md)); receipts are non-undoable control state ([ADR 0032:11](../adr/0032-state-domains-and-undo.md)).
- **[D]** [ADR 0031:11](../adr/0031-mutation-receipts.md) says a receipt persists *grant, task, request, digest*. A standalone human has neither a grant nor a task. A human namespace such as `Namespace::Human { project }` therefore **extends** an accepted persisted shape and needs an ADR-level decision. **[A]/[P]** constraint: it must not require an AI grant, a task, an agent connection or a paired client.
- **[P]** The human namespace is never reachable from an MCP-built `Request`. Enforcement lives in the authorizer, not in the namespace type.
- **Actor authorization ordering [U].** For a human operation, "authorization" is the UI-side actor check (the Tauri command boundary), not a grant lookup. That ordering rule (actor verified before receipt lookup, same as MCP) is a proposal; the human actor's construction is not yet specified anywhere on `main`.

## 5. Ordering: separate two questions [D]

**Question 1, authorization before lookup. [A]** Must precede receipt lookup, with no exceptions:
- grant validity and **revocation** (`GRANT_REVOKED`, `GRANT_REQUIRED`);
- connection and **project binding** (`PROJECT_APPROVAL_PENDING`, `PROJECT_SELECTION_REQUIRED`, `PROJECT_CLOSED`);
- ownership of the task by this grant (a task from another grant is `NOT_FOUND`, [MCP_DESIGN:67](../MCP_DESIGN.md#23a-tasks-v1)).

**Question 2, replay before preconditions. [A]** A matching saved effect returns before revision and edit preconditions (`STALE_REVISION`, draft state, command validity).

**Ambiguity [U/D].** Three checks are neither obviously authorization nor obviously a precondition:

| Check | Evidence for "before lookup" | Evidence for "replay first" |
|---|---|---|
| Task cancelled (`TASK_CANCELLED`; UI **Stop**. The MCP catalog has no `task_cancel` tool) | [MCP_DESIGN §9:288](../MCP_DESIGN.md#9-error-model) groups it under Authorization; [SECURITY:16](../SECURITY.md) "cancelled tasks reject mutations" | ADR 0031 says only authorization precedes lookup |
| Task type allows the tool (`TOOL_NOT_IN_TASK_TYPE`) | Also in the Authorization group; SECURITY:16 enforces the allow-list "before queueing" | The user may change a task's type ([AI_DIRECTOR:39](../AI_DIRECTOR.md)), so the type at replay can differ from the type at commit |
| Budget (`BUDGET_EXHAUSTED`) | SECURITY:16 "spend before queueing" | [MCP_DESIGN §8:269](../MCP_DESIGN.md#8-budgets) says replays do not count as calls |

**[P] Resolution that cannot weaken question 1:**
- Revocation, project binding and ownership are checked before lookup, always, and a revoked grant never gets a replay.
- Cancelled task and task type: check **before** lookup (fail closed, matches SECURITY:16 "before queueing"). A retry after **Stop** then returns `TASK_CANCELLED`, and the client recovers committed state through `task_get`. If the owners prefer replay-after-Stop, it must be read-only (return the saved effect, create nothing) and must still sit after question 1.
- Budget: leave **[U]**. An exhausted budget blocking a replay contradicts "replays do not count"; letting it through contradicts "before queueing". This needs an owner statement, because either choice reinterprets accepted text.

## 6. Budget and atomicity effects [P unless marked]

- **[A]** Calls count even when rejected; replays and `BUDGET_EXHAUSTED` calls do not count; mutations count Commands in a committed `timeline_apply` ([MCP_DESIGN §8:269-272](../MCP_DESIGN.md#8-budgets)).
- **[A, derived]** `draft_create` is not a Command, so it adds **zero** mutations; it is one call (a retry that replays does not count). This follows from the counting rules above and needs no further decision.
- **[P]** The call debit and the draft/receipt rows commit in one transaction, so a crash cannot leave a draft with no debit or a debit with no receipt. The accepted text does not specify this atomicity.
- **[U]** Human-created tasks and budgets: assisted launch seeds the task type's default budgets ([AI_DIRECTOR:39-41](../AI_DIRECTOR.md)); whether human operations debit any budget is unspecified. **[P]** None, since budgets bound agents.
- The proposals in this section are for the store slice to confirm. The interplay of budget exhaustion with replay remains **[U]** (§5).

## 7. Test contracts (specification only; none run)

**Pure slice, fail closed**
- `DraftCreate` in `Bootstrap` and `TaskStart`/`TimelineApply` in a human namespace are refused.
- Unknown `operation`, `kind` and `namespace` tags, extra fields, non-canonical or overflowing `base_rev` text, and `receipt_version` 0/3 are refused on restore.
- Effect `rev != 0`, or `base_rev` different from an explicit request, or wrong draft/namespace is `InvalidEffect`, and a tampered digest is `InvalidDigest`.

**Digest**
- `None` and `Some(head)` give different digests; two `None` requests resolved against different heads share one digest and replay the first saved `base_rev`.
- A hand-written canonical-bytes golden for `draft_create` (not produced by the implementation under test), plus the **unchanged** `PR9:tests/receipts.rs:293-296` golden.
- Title and intent are not trimmed or normalized; a changed title, intent or `base_rev` under the same ID is `RequestIdReused`.

**Migration / compatibility**
- A frozen v1 record (`task_start`, `timeline_apply`) restores byte-for-byte under the new code.
- With outer version dispatch: a record with a newer `receipt_version` returns typed `UnsupportedVersion` before its body is parsed; a v1 record restores unchanged. A v2 record with a v1-only body is refused.
- A successful v1 receipt restores and replays after a simulated restart; its stored digest is never recomputed into a different value.
- No test asserts behavior of an already-shipped reader; the PR9 reader's serde-before-version failure is recorded as a documented limit.

**Auth and budget (store-level, later slice)**
- Grant revoked after commit: the retry returns `GRANT_REVOKED`, never `Replay`.
- Wrong project binding or other-grant task: `NOT_FOUND`, no existence leak and no receipt read.
- Cancelled task and task-type change between commit and retry: outcome matches the §5 decision.
- Fault injection between budget debit, draft insert and receipt insert: either all three persist or none do.
- Two concurrent `draft_create` calls with one `request_id`: exactly one draft.
- A human-origin request submitted through the MCP path is rejected by the authorizer, not by the tag.

## 8. Decisions needed

| # | Item | Why |
|---|---|---|
| D1 | Human namespace without grant/task | Extends ADR 0031's persisted shape |
| D2 | Cancelled/type/budget ordering (§5) | Reinterprets accepted wording |
| D3 | *Continue in…* atomicity | Accepted text silent; affects receipts |

Routine, no owner gate: `intent` bounds, field names, error-code choice for an unsupported `base_rev`, decimal adapters, and the version-dispatch encoding.

## 9. Gates for this PR

Docs-only. Diff scope, reference resolution and whitespace were checked; no Rust, TypeScript, Cargo or dependency change, and no completed implementation or test gate is claimed. Commands and logs are in the pull request.
