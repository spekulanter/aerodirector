# AeroDirector — MCP Design

- **Status:** planning baseline, 2026-10-05.
- **Sources:** C17 (authorization), C19 (tool surface), C20 (egress), C03 (receipts), C01 (time args) in [`proposal/CLAUDE_RESPONSE.md`](proposal/CLAUDE_RESPONSE.md); proposal §9.1–9.5; [`research/ai-cli-mcp.md`](research/ai-cli-mcp.md) (R-AI) §1.3, §2.3, §3. Decision-table rows D#27–D#30.
- **Related:** [AI_DIRECTOR.md](AI_DIRECTOR.md) (budgets, task types, drafts) · [CLAUDE_CODE_INTEGRATION.md](CLAUDE_CODE_INTEGRATION.md) (client setup)

> **Principle.** MCP is a client of the same Command layer that the UI uses (brief §24, D#2). The tool registry lives in `aero-mcp` and contains no edit logic: tools validate their input, construct a server-side actor, and call the CommandBus or a snapshot query. Every policy (authorization, budgets, consent, confirmation) is enforced **server-side**. Annotations are hints to clients and are never relied on (R-AI §3.2).

---

## 1. Transports

| Transport | Status | Shape |
|---|---|---|
| **stdio shim → per-user named pipe** | **Default; the only path behind "Copy setup command"** | The client launches `aerodirector-mcp.exe --grant adg_…` (from `%LOCALAPPDATA%\Programs\AeroDirector\`, or the `/mnt/c/…` path from WSL through interop). The shim relays stdio framing to `\\.\pipe\AeroDirector.<user-SID>.<instance_id>`. This works under WSL NAT and mirrored networking alike (R-AI §3.4, VERIFIED NAT loopback failure). |
| Loopback Streamable HTTP | **Opt-in** (Settings → AI Providers → Advanced), off by default | `127.0.0.1:<random>` only, never `0.0.0.0`. The **grant token** is the bearer token (scoped and revocable, never per-install-global; G-6). `Origin` and `Host` are validated (403 on mismatch). It exists for HTTP-only clients and mirrored-mode WSL. It is not built unless a target client needs it (C21). |

**Pipe hardening (G-5):**

- The pipe is created with `FILE_FLAG_FIRST_PIPE_INSTANCE`, an explicit DACL (user SID + current logon SID only) and `PIPE_REJECT_REMOTE_CLIENTS`. The server checks `GetNamedPipeClientSessionId` against its own session.
- The **shim verifies the server**: `GetNamedPipeServerProcessId` → image path must be the installed `AeroDirector.exe` (plus the Authenticode publisher once builds are signed). Otherwise the shim refuses.
- The shim opens the pipe with `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION`. The server **never impersonates**: identity comes from the grant token, not from the Windows token.
- Whether shims launched through WSL interop carry the same logon SID is UNVERIFIED and checked in **SP-10**. If they do not, the documented fallback is the HTTP-mirrored alternative from SP-11.

**Shim behaviour:**

- **Discovery.** The shim lists `AeroDirector.<SID>.*` pipes and tries each until the binding rules (§2.2) resolve. With several candidates and no `--project`, the call returns `PROJECT_SELECTION_REQUIRED`.
- **App not running.** The shim embeds the **full static tool catalog**, generated at build time from the same registry and versioned by a catalog hash. Clients list the real tools, and every call returns `APP_NOT_RUNNING` with the hint *"Start AeroDirector and retry."* The shim does not depend on `list_changed`, and it does not auto-launch the GUI by default.
- **Version check.** On connect, the shim and the app compare catalog hashes. A mismatch returns `VERSION_MISMATCH` (hint: update or reinstall the shim registration).
- **Framing.** Each pipe connection is its own rmcp session. JSON-RPC ids are never multiplexed across clients. Frames are capped at 16 MiB, and backpressure is bounded per connection.

## 2. Authorization and project binding (C17 resolution)

### 2.1 Grants (G-1)

- *Settings → AI Providers → Connect* mints a grant: `{grant_id, label ("Claude Code · WSL Ubuntu"), token (256-bit, stored hashed), scopes, created, last_used, revoked}`.
- The token is embedded in the registration command (`--grant adg_…`). It therefore lives in the CLI's MCP config, which any same-user process can read. That is consistent with the threat model (§2.5).
- Each grant can be revoked individually. Revocation takes effect on the next call.
- A connection **without a valid grant** sees only `app_status` and `pairing_status`. Its first call raises an in-app **"Allow this client?"** prompt, which can mint a grant.

### 2.2 Project binding (G-2)

- **Per-project approval.** The first time a grant is used on a project, an in-app prompt offers *Allow for this project / Once / Deny*.
- **One binding per connection.** Each MCP connection binds to exactly one `(instance_id, project_id)`:
  - It is auto-bound only when **exactly one** approved project is open in **one** instance.
  - Otherwise every tool except `app_status`, `pairing_status` and `session_bind_project` returns `PROJECT_SELECTION_REQUIRED {open_projects[]}`.
- **The binding is immutable for the connection.** Window focus never changes it. Closing the project returns `PROJECT_CLOSED`, and re-binding is explicit.
- **Every result includes `project: {id, name}`.** Draft, job, task, preset and import-selection ids that belong to another project or grant return `NOT_FOUND`, never `FORBIDDEN`, so the server does not reveal that they exist.

### 2.3 Actor and ownership (G-3, G-4)

- **The server constructs the actor:** `{kind:"agent", grant_id, connection_id, task_id, label}`. Hello fields such as `client_hint` and `env` are stored only as **unverified labels**.
- MCP can never act as `user` or `system`. UI-only Commands are absent from the registry **and** rejected by actor kind at the CommandBus. These are: accept draft, discard other agents' drafts, undo/redo on main, trusted mode, settings, and cache clear.
- **Ownership:**
  - **Tasks** are owned by the grant that started them.
  - **Drafts** are owned by `(grant_id, task_id)`. Edit, submit and discard require the same grant and task.
  - **Jobs** are owned by `(grant_id, task_id)`. `job_status`, `job_wait` and `job_cancel` work for the owning grant only.
  - The user sees and controls everything.
  - Mutations and job starts from a cancelled task return `TASK_CANCELLED`.

### 2.3a Tasks (V1)

A task is the unit that budgets, consent, drafts, jobs and the activity log hang on. It exists from V1, because V1 already has budgeted reads.

- **Create.** `task_start {request_id, task_type?, title?}` creates a task and returns `{task_id, task_type, budgets_left}`. `task_type` defaults to `footage_search`. The `request_id` of `task_start` is unique per grant (the bootstrap receipt namespace), so a retry after a lost reply returns the same task instead of a second one.
- **Use.** Every tool except `app_status`, `pairing_status`, `session_bind_project`, `project_get_overview` and `task_start` takes a **required** `task_id` argument. Egress-gated reads, mutations and job starts are therefore always charged to an explicit task, and the agent establishes the task **before** its first budgeted read.
- **Resume.** There is no separate resume call. After a reconnect the agent keeps passing the same `task_id`; `task_get {task_id}` returns its state, type, budgets left, consent state and open drafts. A task from another grant returns `NOT_FOUND`.
- **The agent cannot change the type** of a task. To move from searching to editing, it starts a new task (for example `task_type:"edit"`). The user can change a task's type in the AI Director panel.
- **End.** A task ends when its last draft is submitted, accepted or discarded and the agent stops calling, when the user presses **Stop** (the task becomes cancelled), or after 24 h without calls (it becomes idle and can still be resumed by id).
- Budgets and consent are persisted with the task and survive reconnects ([§7.2](#72-consent), [§8](#8-budgets)).

### 2.4 Idempotency (C03)

- Every mutating or job-starting tool **requires** `request_id` (string ≤64 chars, unique per task). For `task_start`, which has no task yet, it is unique per grant.
- A `receipts` row is written **in the same SQLite transaction** as the effect. A retry with the same id and digest returns the stored result before any precondition is checked. The same id with a different digest returns `REQUEST_ID_REUSED`.
- `expected_rev` is **required** on every tool that changes or closes a draft (`timeline_apply`, `draft_submit`, `draft_discard`), and every result returns the new rev.
- Receipts live at least as long as the task + 30 days, and at least as long as the draft.

### 2.5 Stated boundary (G-7, C20)

Same-user malware that can read the CLI config or inject into AeroDirector is out of scope. *AeroDirector controls only what its own tools return. The external CLI's own file and network tools are outside its control.* The setup screen states this in plain language.

## 3. Protocol revisions

- **rmcp** (Rust, Tier 1) serves **2025-11-25** (initialize-based) and **2026-07-28** (stateless, `server/discover`) (R-AI §3.1, §3.3). Claude Code's v2 client runtime negotiates 2026-07-28, and its rollout for stdio is ongoing. CI runs the conformance suite against the real shim for both revisions (D#28).
- **Stateless by design.** All cross-call state is held in explicit server-minted handles (`tsk_`, `drf_`, `job_`, `rev`, and later `sel_`) passed as arguments. The server never keeps a "current draft" for a connection.
- **Not relied on:** sampling, roots and logging (all deprecated in 2026-07-28), and **elicitation**. Headless clients cancel elicitation and its delivery differs between revisions, so confirmations happen in AeroDirector's own UI.
- **Tasks extension** (`io.modelcontextprotocol/tasks`): adopted only after both CLIs are verified to support it. Until then our `job_*` tools are the portable path.
- **Results.** Each result has `structuredContent` typed by an `outputSchema` (JSON Schema 2020-12) plus a text summary of at most 3 lines for clients that ignore structured content. Input schemas are strict (`additionalProperties: false`).
- **Size.** Each result is ≤15 k tokens (Claude Code caps MCP output at 25 k). List tools use a cursor and `limit` (default 50), compact rows by default, and `detail:"full"` on request.
- **Server `instructions`** (≤512 chars, because Codex reads only that much):

  > AeroDirector edits drone video. Use only IDs it returns. Start with project_get_overview, then task_start; pass its task_id on every later call and reuse it after a reconnect. Edits go into a draft: draft_create, timeline_apply (typed Commands, request_id, expected_rev), draft_submit; the user reviews and accepts. Long work returns job_id; poll job_wait. Every result reaches your provider: prefer metadata and timeline_lint over images, which are budgeted. Times: {frames}, {tc} or {seconds}.

## 4. Conventions

- **Names** follow `<namespace>_<verb>[_<object>]` in snake_case, e.g. `media_get_contact_sheet`. Dots are not used because OpenAI-style function names reject them (proposal §9.2). Namespaces: `app`, `pairing`, `session`, `task`, `project`, `media`, `analysis`, `timeline`, `effect`, `revision`, `draft`, `preview`, `render`, `job`, `request`, `audio`, `autoedit`, `diagnostics`.
- **IDs, never paths.** No tool accepts or returns filesystem paths or `file://` links. Ids use a type prefix (`med_`, `clp_`, `trk_`, `ttl_`, `trn_`, `mrk_`, `fx_`, `lut_`, `prs_` for render presets, `pvw_` for previews, `drf_`, `job_`, `tsk_`, `adg_` for grants, and from Phase 2 `rot_` for import roots and `sel_` for import selections), so a model cannot pass a media id where a clip id is expected. Image outputs can also be read as `aero://` resources under the same egress rules (§7).
- **Time arguments (C01 §6):**
  - `SeqTimeArg = {frames:int} | {tc:"HH:MM:SS;FF"} | {seconds:number}`, in sequence frames.
  - `SrcTimeArg` has the same shape but counts source frames or uses source timecode.
  - Seconds snap to the nearest frame, and the snap is reported in `warnings[]`.
  - Results return `frames`, `tc`, and `samples` (48 kHz) for audio-bearing positions.
  - Ranges are half-open `[in, out)`.
  - `SrcTime.ticks` and any value that can exceed 2⁵³ are serialized as JSON strings.
- **Untrusted strings** (SRT text, filenames, titles, markers) are returned in typed data fields and are never concatenated into `instructions` or descriptions. This is a prompt-injection boundary.
- **Command types** inside `timeline_apply` use the `aero-core` Command names (`TrimItem`, `AddClip`, …). The `oneOf` schema is generated from the Command definitions, so there is no hand-maintained duplicate.

## 5. Tool catalogue

**Legend.**

- **Phase:** V1 = read-only MCP milestone; V2 = MVP exit; P2/P3/P4 = later phases (§5.7).
- **Annotations:** RO = `readOnlyHint:true`; D = `destructiveHint:true`; I = `idempotentHint:true`; every tool has `openWorldHint:false`.
- **Class:** read (returns metadata, which still leaves the PC; §7) · egress (returns pixels; consent and image budget, §7) · mutate (needs `request_id`) · job (returns a `job_id`) · confirm (needs human confirmation in the app).
- **Task handle.** `task_id` is a required argument on every tool below except `app_status`, `pairing_status`, `session_bind_project`, `project_get_overview` and `task_start` (§2.3a). It is written out in every row so that schemas and examples match.

### 5.1 Pre-binding (available without a grant)

| Tool | Ph. | Ann. | Args → Returns |
|---|---|---|---|
| `app_status` | V1 | RO I | `{}` → `{running, version, catalog_hash, instances:[{instance_id, open_projects:[{id,name}]}] \| omitted without grant}` |
| `pairing_status` | V1 | RO I | `{}` → `{grant: "valid"\|"missing"\|"revoked"\|"pending_user_approval", label?, scopes?, hint}` |

### 5.2 Binding and tasks

| Tool | Ph. | Ann. | Args → Returns |
|---|---|---|---|
| `session_bind_project` | V1 | RO I | `{project_id}` → `{project:{id,name}, instance_id, bound:true}`. Returns `PROJECT_SELECTION_REQUIRED`, `NOT_FOUND` or an approval-pending hint. |
| `project_get_overview` | V1 | RO I | `{}` → `{project, sequence:{rate, width, height, aspect}, counts:{media, items, tracks}, head_rev, my_open_tasks[], my_open_drafts[], luts:[{lut_id, name, model?, color_mode?}], presets_summary:{validated, unavailable}, capabilities_summary, privacy:{frames_mode, precise_location:false}, task_types[]}`. Counted against the grant, not a task; recorded in the ledger. |
| `task_start` | V1 | — | `{request_id, task_type?, title?}` → `{task_id, task_type, budgets_left, consent:{frames:"ask"\|"allowed"\|"blocked"}}`. `task_type` defaults to `footage_search`. `request_id` is unique per grant. |
| `task_get` | V1 | RO I | `{task_id}` → `{task_id, task_type, title, state:"open"\|"idle"\|"cancelled", budgets_left, consent, open_drafts[], running_jobs[]}` |

### 5.3 Read

| Tool | Ph. | Ann. | Args → Returns |
|---|---|---|---|
| `media_list` | V1 | RO I | `{task_id, filters?:{model, color_profile, fps, resolution, min_duration, rating, flag, offline}, sort?:{by:"name"\|"captured_at"\|"duration"\|"rating", dir}, cursor?, limit?, detail?}` → `{items:[MediaRow], next_cursor?}`. Rows carry filenames only; GPS is minimized (§7.3). |
| `media_get` | V1 | RO I | `{task_id, media_id}` → full card: probe summary, DJI claims with confidence and provenance, color profile + override, LUT assignment, proxy and LRF state, telemetry *presence* summary, identity state (`verified`, `verifying` or `offline`) |
| `timeline_get` | V1 | RO I | `{task_id, draft_id? \| rev?, range?:SeqRange, detail?:"compact"\|"full"}` → `{branch, rev, tracks[], items[], transitions[], markers[]}` (defaults to main head) |
| `revision_diff` | V1 | RO I | `{task_id, from:{rev \| draft_id}, to:{rev \| draft_id}}` → semantic diff grouped per item: `[{entity, change, before, after, summary}]` |
| `effect_list_types` | V1 | RO I | `{task_id}` → node registry: `[{type:"aero.color.basic@1", params:{name:{kind, min, max, default, unit, animatable}}, domain, summary}]`. The MVP nodes are listed in [UI_UX.md §4.2](UI_UX.md). |
| `render_list_presets` | V1 | RO I | `{task_id}` → `{presets:[{preset_id:"prs_youtube_4k", name, codec, profile, bit_depth, width, height, rate_policy, route:{status:"validated"\|"unavailable", encoder?, validated_at?}, alternatives?:[preset_id]}]}`. Lists the brief §36 presets plus the user's saved Custom presets. Only presets whose route is `validated` are accepted by `render_final`; an unavailable one returns `CODEC_UNAVAILABLE` with its E-3 alternatives. |
| `timeline_lint` | V2 | RO I | `{task_id, draft_id? \| rev?}` → `{rev, issues:[{issue_id, rule, item_ids, severity:"error"\|"warning", message}]}`. MVP rules need no analysis: flash frames, clips <0.5 s, missing technical LUT on log clips, insufficient handles, `normalize pending`, offline media in range. |
| `request_get_receipt` | V2 | RO I | `{task_id, request_id}` → stored result or `NOT_FOUND`. For a lost `task_start` reply, call `task_start` again with the same `request_id`. Before V2, recover any V1 tool that carries a `request_id` by retrying it with the same `request_id`. |
| `job_status` | V1 | RO I | `{task_id, job_id}` → `{state, progress:{done, of, fps?, eta_s?}, result?, error?}` |
| `job_wait` | V1 | RO | `{task_id, job_id, timeout_s ≤45}` → like `job_status`. It returns when the job reaches a terminal state or the timeout passes (under Codex's 60 s default tool timeout). |

### 5.4 Egress-gated read (returns pixels; §7)

Each tool has a **bounded fast path**: when the image is ready within 5 s (cached tiles, a warm frame worker), it is returned inline. Otherwise the call returns `{job_id, estimate_s}` and the image arrives in the `result` of `job_wait` or `job_status`. Consent and the image budget are checked when the call is made; the image budget is charged only when pixels are actually returned.

| Tool | Ph. | Ann. | Args → Returns |
|---|---|---|---|
| `media_get_contact_sheet` | V1 | RO | `{task_id, media_id, range?:SrcRange, count ≤16}` → `image` (JPEG, long edge ≤1568 px, ≤350 KB, timecodes burned in) + `{frames:[{index, src:{frames, tc}}]}` + `aero://` resource; or `{job_id, estimate_s}` |
| `media_get_frames` | V1 | RO | `{task_id, media_id, range:SrcRange, fps? \| count ≤8, quality?:"proxy"\|"full"}` → ≤8 `image` items + per-frame times; or `{job_id, estimate_s}` |
| `preview_get_frame` | V1 | RO | `{task_id, draft_id? \| rev?, at:SeqTimeArg}` → one `image` of the composited timeline frame; or `{job_id, estimate_s}` |

### 5.5 Mutation (drafts only)

| Tool | Ph. | Ann. | Args → Returns |
|---|---|---|---|
| `draft_create` | V2 | — | `{request_id, task_id, title, intent, base_rev?}` → `{draft_id, base_rev, rev:0}`. `base_rev` defaults to main head. The task's type must allow mutations, otherwise `TOOL_NOT_IN_TASK_TYPE`. |
| `timeline_apply` | V2 | — | `{request_id, task_id, draft_id, expected_rev, commands:[Command] (1–50)}` → `{rev, summary, entity_changes[], warnings[]}`. Atomic: all commands commit or none do. |
| `draft_submit` | V2 | — | `{request_id, task_id, draft_id, expected_rev, note?}` → `{status:"submitted", review_url_hint}`. The draft is frozen, and the review card appears in the app. |
| `draft_discard` | V2 | D | `{request_id, task_id, draft_id, expected_rev}` → `{status:"discarded"}`. Own drafts only, open or submitted, never accepted. `expected_rev` must equal the draft's current rev (for a submitted draft, its frozen rev); otherwise `STALE_REVISION`. This stops an agent from discarding work it has not seen, for example edits made by another connection resuming the same task. |

`timeline_apply` is not marked destructive: its effects stay inside a draft and are reversible until a human accepts them.

**MVP Command set** (each with a footprint declaration, C02 D-2):

| Area | Commands |
|---|---|
| Items | `AddClip{media_id, track_id, at, src_in, duration \| src_out}`, `RemoveItem`, `MoveItem`, `TrimItem{item_id, edge, to, mode: ripple \| overwrite}`, `SplitItem`, `SetSpeed{item_id, speed: rational 1/4…4}`, `SetConform{item_id, mode: slow_motion \| real_time}` |
| Structure | `AddMarker`, `RemoveMarker`, `SetTransition{from_item, to_item, kind: cut \| crossfade \| dip_black \| dip_white, duration, alignment}`, `RemoveTransition` |
| Effects and color | `InsertNode`, `RemoveNode`, `SetNodeParams`, `SetKeyframes` (for the MVP nodes in [UI_UX.md §4.2](UI_UX.md)), `ApplyLut{item_id, lut_id, intensity}` (creative LUT; the technical input transform is system-managed) |
| Audio | `AddMusic{media_id, track_id, at, …}`, `SetAudioItem{gain_db, fades, mute, normalize}` |
| Titles | `AddTitle{preset, text, at, duration}`, `SetTitle` |

Ramp, reverse and freeze-frame Commands are reserved and rejected by the v1 validator with `UNSUPPORTED_COMMAND` until Phase 2 (D#36).

**Sugar tools** (`timeline_trim_item`, `timeline_add_clip`, …) are added **only if SP-11's A/B shows at least a 10 percentage-point gain** in success rate. They would be generated from the same Command schema and contain no separate logic.

### 5.6 Job and confirmation

| Tool | Ph. | Ann. | Args → Returns |
|---|---|---|---|
| `preview_render` | V2 | — | `{request_id, task_id, draft_id? \| rev?, range:SeqRange, max_height ≤720, acknowledge_lint?:bool}` → `{job_id, estimate_s}`. Result: a contact-sheet `image` (one frame per cut), a `preview_id` the **user** can open in the review card, and the `timeline_lint` output. The preview mp4 stays on the PC and is not readable through MCP. It writes files and uses the GPU, so it is **not** read-only. It counts toward the preview budget. **Lint gate:** the first preview in a task is always allowed. For every later one the server runs `timeline_lint` on the target revision itself. If any `error`-severity issue remains, the call fails with `LINT_UNRESOLVED {issues}` unless `acknowledge_lint:true` is passed; the acknowledged issue ids are then recorded in the activity log. Warnings never block. |
| `job_cancel` | V1 | I | `{request_id, task_id, job_id}` → `{state:"cancelling"\|"cancelled"}` (owning grant only) |
| `render_final` | V2 | — | `{request_id, task_id, rev (main only, never a draft), preset_id, range?}` → `{job_id, state:"awaiting_user_confirmation"}`. `preset_id` comes from `render_list_presets`. The render starts only after in-app confirmation, where the user also sees the destination. The single exception is per-project **trusted mode**: off by default, shown with a visible badge, it skips the confirmation only for a render into the project's `exports/` folder. It never skips draft acceptance and never overwrites anything. Every output is create-new with a numbered suffix. Sets `_meta["anthropic/requiresUserInteraction"]=true`; the Codex per-tool approval setting is documented in setup. |

### 5.7 Later phases (catalogue reserved; each tool joins the registry and the static catalog when its phase ships)

| Tool | Ph. | Class | Sketch |
|---|---|---|---|
| `revision_list` | P2 | read | Main history with titles and actors |
| `media_get_telemetry` | P2 | read | `{task_id, media_id, range, channels[], max_points ≤500}`; recorded and derived channels are labelled; location minimized unless the precise-location toggle is on |
| `media_search_moments` | P2 | read | Text + filters → ranked segments with scores and reasons |
| `analysis_get` | P2 | read | Segments, labels and scores with provenance |
| `analysis_run` | P2 | job | Levels L1–L4 only; returns `job_id` + estimate |
| `media_list_import_roots` | P2 | read | `{task_id}` → `[{root_id:"rot_…", label}]`: folders the user approved for imports in Settings. Labels only, never paths. |
| `media_request_import` | P2 | confirm | `{request_id, task_id, root_id?, note}` → `{selection_id:"sel_…", state:"awaiting_user"}`. AeroDirector opens **its own** file picker, starting in that root if given, with the agent's note. The user picks the files; the selection becomes `ready` with a count and filenames, or `declined`. |
| `media_import` | P2 | mutate + job | `{request_id, task_id, selection_id}` → `{job_id}`. Imports exactly the files the user picked, and nothing else. A selection that is not `ready` returns `SELECTION_PENDING`. No import tool ever accepts or returns a path. |
| `media_generate_proxies` | P2 | job | For media already in the project |
| `audio_detect_beats` | P4 | job | Beat, downbeat and section grid for a music item ([AI_DIRECTOR.md §9](AI_DIRECTOR.md)) |
| `autoedit_plan` | P4 | job | Style strategy + duration + aspect + music → a new draft |
| `diagnostics_get_report` | P3 | read | Allow-listed, sanitized report only (C20); Troubleshooting tasks only |

### 5.8 Deliberately absent (never in the registry)

Any shell, FFmpeg-argument or arbitrary-path tool. Any file deletion, cache clearing, settings change, or trusted-mode toggle. **Accepting drafts**, undo/redo on main, and `revision_restore` on main (an agent opens a draft from an old revision instead). Transfer of original media, proxies, preview renders or final exports. Agent import before Phase 2. Brief §25/§46; D#29.

## 6. Job handles

- Work that can take longer than about 5 s is a job. The tool returns `{job_id, estimate_s}` immediately; the client then uses `job_wait` (≤45 s per call), `job_status` or `job_cancel`. The job tools ship in **V1**, because V1's frame and contact-sheet tools can fall back to a job (§5.4).
- **States:** `pending → running → succeeded | failed | cancelled | interrupted`. `render_final` adds `awaiting_user_confirmation → (running | declined)`.
- Jobs implied by an edit are inserted through the outbox in the same transaction as the edit (C04).
- **Cancel timeline:** acknowledged ≤200 ms; process tree stopped ≤2 s; owned outputs cleaned ≤5 s after exit (C15).
- Progress also streams into the Background Tasks and Activity panels. An agent can see only its own grant's jobs. The user sees all jobs.

## 7. Egress and privacy (C20)

### 7.1 What counts as egress

We assume the connected client sends every tool result to its model provider; this is true for Claude Code and Codex. **Every result is therefore egress**, in one of two kinds:

| Kind | What | Gate | Ledger |
|---|---|---|---|
| **Metadata** | Text and structured data: media cards, filenames, timeline JSON, diffs, lint, preset lists, telemetry summaries | Project approval (§2.2) + the metadata policy (§7.3). No per-task prompt. | One row per call: `kind:"metadata"`, tool, media ids, bytes |
| **Pixels** | Images from §5.4 tools, the `preview_render` contact sheet, and any `aero://` image resource read | Consent (§7.2) + image budget (§8) + size caps (§7.4) | One row per call: `kind:"pixels"`, tool, media ids, image count, bytes, thumbnails |

- A resource read passes the **same** consent, budget, size cap and ledger as the tool that produced it.
- **What never leaves through AeroDirector's tools:** original media, proxies, preview mp4 files and final exports. They stay on the PC. The only pixels that leave are the consented, size-capped JPEG previews above.

### 7.2 Consent

- **Modes,** set per grant and project: **Ask** (the default) / **Always** / **Never**.
- **Ask is once per task.** The first pixel request in a task raises the prompt. The answer is stored **with the task**, so it survives reconnects and is not reset by a new connection resuming the same `task_id`. A new task asks again.
- **Prompt text:** *"Allow sending frames **to the connected AI client** (which may upload them to its provider)?"* Buttons: *Allow for this task*, *Always for this client*, *Deny*.
- Under **Never**, or after *Deny*, pixel tools return metadata only, with `PRIVACY_BLOCKED`.
- The project-approval prompt (§2.2) states that approving the project lets the client receive metadata, and that the metadata reaches its provider.

### 7.3 Metadata policy (default)

- GPS is rounded to 2 decimals (about 1 km).
- Home point and serial numbers are omitted.
- Filenames are returned without directories.
- Precise location needs a separate per-project toggle.
- The policy applies to every metadata result, including `media_list`, `media_get`, and later `media_get_telemetry`.

### 7.4 Image caps and fallback

- Contact sheet ≤16 tiles; `media_get_frames` ≤8 images; JPEG with long edge ≤1568 px and ≤350 KB; each image counts against the task's image budget.
- **Codex image support is UNVERIFIED** (SP-11). If unsupported, results degrade to an `aero://` resource + a text description of tile timecodes, and the result says so.

### 7.5 Ledger and logs

- Every result is recorded `(ts, grant, task, tool, kind, media_ids, images, bytes)` and shown in the Activity panel and the top-bar indicator, which shows metadata and pixels separately ([UI_UX.md §8](UI_UX.md)).
- The persistent log stores argument **digests**. Full-argument debug logging is opt-in, field-level redacted, and kept for 24 h.

## 8. Budgets

Enforced in `aero-mcp` per `(grant, task)`, independently of model goodwill. Budgets are persisted with the task and survive reconnects.

**Dimensions and counting rules:**

| Dimension | Counts | Does not count |
|---|---|---|
| Tool calls | Every call that carries the task's `task_id`, **including calls rejected for validation, staleness or policy** | Receipt replays (same `request_id` and digest), calls rejected with `BUDGET_EXHAUSTED`, and transport failures (`APP_NOT_RUNNING`, `VERSION_MISMATCH`, `BUSY`) |
| Images | Images actually returned to the client | Calls blocked by consent, failed jobs |
| Preview renders | `preview_render` jobs that start, including ones the agent later cancels | Jobs that fail for internal reasons, and calls rejected with `LINT_UNRESOLVED` |
| Mutations | Commands inside a **committed** `timeline_apply` (a 14-command batch counts 14) | Rejected batches, which commit nothing |
| Wall time | Time from `task_start` to the last call, excluding time the task waits on a user prompt | |

**Defaults** come from the task type ([AI_DIRECTOR.md §2](AI_DIRECTOR.md)). Every default is finite; no dimension is unlimited.

**Grant ceilings.** Each grant has a per-task ceiling that a task-type default can never exceed. The default ceiling is: 240 calls, 64 images, 6 preview renders, 800 mutations, 30 min wall time. The user can change it per grant in *Settings → AI Providers*. Only the user raises budgets, either for one task (**+1 iteration** on the task card adds one preview render, 20 calls, 8 images and 5 min, even above the ceiling) or by raising the ceiling.

**Exhaustion** returns `BUDGET_EXHAUSTED {budget, used, limit}` with the hint *"Submit the draft and ask the user."*

## 9. Error model

A failed call returns `isError:true` + `structuredContent {code, message, hint, retryable, details}`. `message` and `hint` are written for both humans and models, e.g. *"Clip clp_x has 12 frames of tail handle; use duration ≤24 frames for a centered crossfade or alignment 'start'."* Codes form a **closed enum**:

| Group | Codes |
|---|---|
| Transport/version | `APP_NOT_RUNNING`, `VERSION_MISMATCH`, `BUSY` (actor queue full; retryable) |
| Authorization | `GRANT_REQUIRED`, `GRANT_REVOKED`, `PROJECT_APPROVAL_PENDING`, `PROJECT_SELECTION_REQUIRED`, `PROJECT_CLOSED`, `NOT_FOUND`, `TASK_CANCELLED`, `TOOL_NOT_IN_TASK_TYPE` (the task type's allow-list excludes this tool; start a task of another type) |
| Concurrency/idempotency | `STALE_REVISION` (`expected_rev` mismatch; `details.current_rev`), `REQUEST_ID_REUSED`, `DRAFT_NOT_OPEN` (submitted, discarded or accepted) |
| Validation | `INVALID_ARGUMENT`, `OUT_OF_BOUNDS`, `INSUFFICIENT_HANDLES`, `OVERLAP_ON_MAGNETIC_TRACK`, `UNSUPPORTED_COMMAND` (e.g. a reserved ramp), `MEDIA_OFFLINE`, `SOURCE_CHANGED` |
| Policy | `REQUIRES_CONFIRMATION`, `PRIVACY_BLOCKED`, `BUDGET_EXHAUSTED`, `LINT_UNRESOLVED` (a repeat `preview_render` without a clean lint; §5.6), `SELECTION_PENDING` (Phase 2 import selection not yet confirmed), `CODEC_UNAVAILABLE` (with the E-3 alternatives in `details`) |
| Internal | `INTERNAL` (with `details.log_ref`; never a stack trace or path) |

## 10. Testing hooks

- **Conformance:** both protocol revisions through the real shim and pipe.
- **SP-10 authorization matrix:** another Windows user, an unpaired client, forged `actor:user/system`, two clients × two projects, a stale or cancelled task, another grant's `task_id`, a pipe squatter, a revoked grant, and focus changes mid-call.
- **Budget persistence:** exhaust a budget, reconnect, resume the same `task_id`, and confirm the budget is still exhausted.
- **Receipt retry:** commit-then-disconnect.
- **Offline catalog:** with the app down, calls return `APP_NOT_RUNNING`.
- **Seeded-secret absence** in every log and diagnostics output.
- **SP-11:** 10 scripted tasks per client × environment, batch-only vs batch + sugar.

**CI fails when an intended suite collects zero cases** (C23).
