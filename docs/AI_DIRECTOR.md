# AeroDirector — AI Director

- **Status:** planning baseline, 2026-10-05.
- **Sources:** Rulings 2 and 6 in [`proposal/POLLY_SYNTHESIS.md`](proposal/POLLY_SYNTHESIS.md); C02, C17, C19–C21 and the phase table in [`proposal/CLAUDE_RESPONSE.md`](proposal/CLAUDE_RESPONSE.md); proposal §8 and §9.6–9.9; R-DJI §C.4, §D ([`research/dji-skycut-nle.md`](research/dji-skycut-nle.md)); R-AI §5 ([`research/ai-cli-mcp.md`](research/ai-cli-mcp.md)); brief §19–23, §30–33, §51–54.
- **Related:** [MCP_DESIGN.md](MCP_DESIGN.md) · [CLAUDE_CODE_INTEGRATION.md](CLAUDE_CODE_INTEGRATION.md) · [UI_UX.md §7](UI_UX.md)

> **What "AI Director" means in each phase.**
> - **MVP (V2):** the agent is the user's own Claude Code or Codex, running in their terminal (Mode A) or started from AeroDirector with **"Open in Claude Code/Codex"** (assisted interactive launch). AeroDirector's AI Director panel is the **review, activity and launch** surface for that external session. It does not host a chat with a model (Ruling 6; pending owner **Q2**).
> - **Phase 3:** the same panel gains an in-app chat backed by API-key providers.
> - **Mode B** (AeroDirector spawns the user's subscription CLI headlessly) is **not built** unless the Ruling 6 conditions are met.

---

## 1. Footage Intelligence

**Hierarchical, local-first, cached.** A cloud LLM never analyses every frame (brief §20).

| Level | Input | Work | Phase |
|---|---|---|---|
| **L0 Ingest** | Container, SRT, djmd | Probe, DJI claims, color profile, telemetry summary, identity tiers ([DJI_MEDIA.md](DJI_MEDIA.md)) | V0/V1 |
| **L1 Signals** | LRF/browse proxy at 4 fps, 320 px luma | Exposure percentiles and clipping (measured **after** the technical input transform), blur (clip-normalized variance of Laplacian), noise, pHash, global motion (sparse KLT + RANSAC in Rust; no OpenCV in v1), jitter, horizon (gimbal roll first, Hough fallback) | 2 |
| **L2 Segments + movement** | L1 + telemetry | Split segments within a take on motion-class or content change. Movement class from **telemetry first**, optical flow second (R-DJI §D.3): hover, rise, descend, forward, back, lateral, orbit, pan, tilt, top-down, FPV | 2 |
| **L3 Semantics** | Segment keyframes at about 1 fps | **SigLIP 2 base** (Apache-2.0) ONNX via `ort` + DirectML (CPU fallback): embeddings, zero-shot labels, text search (sqlite-vec) | 2 |
| **L4 Scores** | L1–L3 | Rules + a small aesthetic head → per-segment `quality`, `motion_smoothness`, `interest`, `opener`/`closer`/`transition` suitability | 2 |
| **L5 LLM vision** | Contact sheets of the top-K segments | **Only on request** by the user or an agent, through the connected client, and egress-gated ([MCP_DESIGN.md §7](MCP_DESIGN.md)). Stored as `analysis(analyzer="llm.vision", provider, model, prompt_version)` | 3 |

**Rules:**

- **Cache keys.** Results are keyed by `(content_or_provisional_id, analyzer_id, analyzer_version, params_hash)`, with LLM results additionally keyed by `(provider, model, prompt_version)`. LLM results are **never** recomputed automatically, and bumping an analyzer version invalidates only that analyzer.
- **Provenance.** Every label records its source (`telemetry`, `flow`, `siglip`, `llm`, `user`). User decisions (rating, pick/reject, color override) are never overwritten silently (brief §44).
- **Shot-cut detection** (TransNetV2) runs only on media flagged as edited or multi-cut.
- **License bans:** Ultralytics YOLO (AGPL) and MobileCLIP (research-only) (R-DJI §D.2).
- **Open measurements:** SigLIP 2 cost on DirectML iGPU vs dGPU, and movement-classification accuracy, are UNVERIFIED and get a Phase 2 spike against the SP-08 corpus.

## 2. Task types

Each task type selects a tool allow-list, default budgets and a brief template. Rules:

- **Who picks the type.** In Mode A the agent declares `task_type` in `task_start` ([MCP_DESIGN.md §2.3a](MCP_DESIGN.md)), or the user picks it in the assisted-launch dialog, in which case AeroDirector creates the task and puts its `task_id` in the brief. `task_start` without a type gets **Footage Search**. The agent cannot change a task's type; the user can.
- **Who can raise budgets.** The server clamps every budget to the grant's ceiling ([MCP_DESIGN.md §8](MCP_DESIGN.md), default 240 calls, 64 images, 6 preview renders, 800 mutations, 30 min). Only the user raises budgets.
- **How budgets count.** Calls count even when rejected for validation, staleness or policy; mutations count committed Commands only; images count only when returned. The full rules are in [MCP_DESIGN.md §8](MCP_DESIGN.md).
- **Phase 3** adds a local classifier: keyword and UI-context rules first; an ambiguous request triggers one read-only model call to classify it.

Default budgets, in the order calls, images, preview renders, mutations (Commands), wall time. Every value is finite.

| Task type (`task_type`) | Allowed tools | Calls | Images | Previews | Mutations | Wall | Notes |
|---|---|---|---|---|---|---|---|
| Footage Search (`footage_search`) | Metadata reads, `timeline_get`, `task_get`; search tools from Phase 2 | 10 | **0** | 0 | 0 | 2 min | Default for `task_start`. "Find the best orbit of the church" never triggers full-video reasoning (brief §54). Images only if the user raises the budget. |
| Edit (`edit`) | Reads, egress reads, draft tools, `timeline_lint`, `preview_render` | 60 | 12 | 1 | 200 | 10 min | |
| Creative Direction (`creative_direction`, incl. Auto Edit refine) | Edit + the preview loop | 120 | 32 | **3** | 400 | 15 min | |
| Color Suggestion (`color_suggestion`) | Reads, draft tools limited to node and LUT Commands, `preview_get_frame` | 30 | 8 | 0 | 60 | 5 min | |
| Project Analysis (`project_analysis`) | Reads + `analysis_run` (Phase 2) | 30 | 4 | 0 | 0 | 10 min | Phase 2 |
| Troubleshooting (`troubleshooting`) | `diagnostics_get_report` only: redacted logs, render settings, capabilities | 20 | 0 | 0 | 0 | 5 min | Phase 3. No media and no unrelated files (brief §41) |
| Effect Creation | Effect registry + constrained custom-WGSL tools | set in Phase 5 | | | | | Phase 5 |

A tool outside the task type's allow-list returns `TOOL_NOT_IN_TASK_TYPE`.

The budget values in this table are planning defaults. **SP-11** measures real task traces, and the defaults are tuned before V2 exit.

## 3. AI Director flow (MVP, Mode A)

```
User (terminal, or the AI Director panel → "Open in Claude Code/Codex" with a written request)
  → agent: pairing_status, then session_bind_project if needed
  → project_get_overview                                  (metadata; ledger)
  → task_start{task_type:"edit"} → task_id                (or the task_id from the launch brief)
  → reads with task_id: media_list, media_get, timeline_get, effect_list_types, render_list_presets
                                                          (metadata; counted, ledger)
  → optional pixel reads with task_id: media_get_contact_sheet, media_get_frames
                                                          (consent once per task + image budget; may return job_id)
  → draft_create{task_id} → timeline_apply × N (typed Commands, request_id, expected_rev)
  → timeline_lint → preview_render (budgeted; lint gate) → inspect contact sheet → revise
  → draft_submit
  → AeroDirector: review card (diff + A/B + overlay) → human Accept | Discard | Regenerate | Review only
```

**The panel shows,** live and per task:

- the task card: title, task type, grant label, budgets left;
- Activity rows (§5);
- the draft review card when the agent submits.

**Reconnects.** A reconnecting agent passes the same `task_id`; `task_get` shows what is left. Budgets and consent come back with the task.

**Stop** marks the task cancelled at the editor boundary *first*, so later mutations fail with `TASK_CANCELLED` even while the external CLI keeps running. In Mode A AeroDirector does not own the agent's process, so Stop cannot kill it; the panel says so.

## 4. Drafts and acceptance (Ruling 2)

- **Drafts are branches.** A draft = `{id, base_rev (on main), owner (grant, task), status: open|submitted|accepted|discarded, title}`. Each draft transaction stores the Command (intent and original arguments), its compiled Ops, and its footprint (C02 D-2).
- **Strict accept (MVP exit criterion).** Accept is a **UI-only** command. It is allowed **only if** `main.editable_head == draft.base_rev`, checked inside the actor transaction that commits it. The accepted Ops are exactly those compiled against `base_rev`, so their inverses are correct by construction. Main gains **one** grouped revision and **one undo step** ("AI: tighten second half — 14 changes"). Derived state (proxies, analysis, jobs) never advances `editable_head`.
- **Stale draft** (main moved since `base_rev`). Accept is disabled, and the card says why ("You made 3 edits since Claude started"). Two options:
  - **Regenerate.** AeroDirector writes a regeneration brief (the original request + the draft's diff summary + what changed on main) and hands it to the agent, which builds a new draft on current main. In Mode A the brief is copied to the clipboard and, if requested, sent through assisted launch into a new session. In Phase 3 it is sent in-app.
  - **Review only.** The draft stays read-only for A/B viewing and comparison.
- **V2 stretch: conservative rebase-into-new-draft** (C02 D-3). It re-executes the draft's Commands against current main into a new draft and **excludes** every Command whose footprint intersects the human changes (transitively). Exclusions are listed with the colliding human edit, and the user reviews *current main → new draft*. Partial accept (D-4) uses the same mechanism. This is the **first item cut** if V2 slips, and it is never required for MVP acceptance. It also ships only if the SP-09 footprint-completeness property test passes.
- **No replay, no merge, no "accept the rest".** Replay of precompiled Ops onto a moved main is withdrawn (C02).
- **Revert.** Undo is the linear stack. *Revert to revision N* creates a whole-state draft reviewed and accepted under strict accept. Selective revert is Phase 2.
- **Immutability.** A submitted draft is frozen; further agent edits require a new draft. Accepted drafts keep their Command and Op log for audit.

## 5. Agent Activity log (brief §31)

**What is logged.** Every tool call is a row:

```
⟨time⟩ ⟨grant label⟩ · task ⟨title⟩  ✓ media_list (42 rows)  ✓ created draft drf_4n8x  ✓ 14 edits  ✓ preview rendered (3 frames sent ↑)  ✓ lint: 0 issues  → submitted
```

- Each row is attributed to grant label · unverified env label · task.
- Each row records: tool, argument **digest**, status, duration, egress (images, bytes), and the resulting revision or job.
- **Shown:** actions and results. **Not shown:** model reasoning. AeroDirector does not have the reasoning in Mode A, and the brief says not to show it anyway.

**Persistence and logging.**

- The activity log is persistent in the project DB.
- Full-argument debug logging is opt-in, field-redacted, and kept for 24 h (C20). This replaces the proposal's 7-day debug log.
- Provider calls in Phase 3 are logged at metadata level (provider, model, usage, status, duration). Prompts are not logged by default.

## 6. Preview-loop limits (brief §32)

The loop is: inspect → edit → `preview_render` → inspect the contact sheet → revise → second preview → submit.

**Enforced limits (server-side, per task; [MCP_DESIGN.md §8](MCP_DESIGN.md)):**

- **Preview renders:** at most N per task (Creative Direction = 3, Edit = 1), at ≤720p, with a contact sheet of one frame per cut. The preview mp4 stays on the PC; only the contact sheet goes to the agent.
- **Lint gate:** the server lints the target revision before every preview after the first. Any remaining `error` issue fails the call with `LINT_UNRESOLVED`, unless the agent passes `acknowledge_lint:true`; the acknowledged issues are recorded in the activity log. Warnings never block.
- **Image, mutation and wall-time caps:** the task type's budgets (§2).
- **Exhaustion:** `BUDGET_EXHAUSTED` with the hint "submit the draft and ask the user". The UI offers **+1 iteration**, and nothing loops without the user's involvement.
- **Persistence:** budgets survive reconnects and new connections that resume the same task, so a reconnecting agent cannot reset them.

## 7. Provider abstraction (`AgentProvider`)

The contract follows brief §51. Its shape is fixed now so that Mode A status, launch and the Phase 3 chat share one type.

```rust
trait AgentProvider {
    fn id(&self) -> ProviderId;     // claude_code | codex | anthropic_api | openai_api | local
    async fn check_availability(&self, env: &ExecEnv) -> Availability;
    //   tracked separately: installed, version, auth_class (subscription | api | cloud | unknown),
    //   mcp_configured, mcp_reachable (shim connected on this grant), client_tool_call_seen (a tools/call sent by the client)
    fn capabilities(&self) -> ProviderCaps;            // streaming, resume, images_in_tools, interrupt, structured_out
    async fn run_task(&self, task: TaskSpec, sink: EventSink) -> Result<TaskOutcome>;  // Phase 3+
    async fn cancel(&self, task: TaskId) -> Result<()>;
    async fn resume_session(&self, s: &SessionBinding) -> Result<()>;
}
enum AgentEvent { Started{session}, Text{delta}, ToolCall{tool,args_digest}, ToolResult{status},
                  Usage{..}, LimitReached{kind}, AuthRequired, Error{kind,msg}, Finished{status} }
```

| Adapter | Mechanism | Status |
|---|---|---|
| `ExternalClient` (Mode A) | No process owned. Activity is attributed by grant and connection. | **MVP** |
| `ClaudeCodeAssisted` / `CodexAssisted` | Launch the **interactive**, unmodified CLI in Windows Terminal (native or WSL) in an app-owned workdir ([CLAUDE_CODE_INTEGRATION.md §5](CLAUDE_CODE_INTEGRATION.md)) | **MVP** |
| `AnthropicApi` / `OpenAiApi` | User-supplied API key in Windows Credential Manager; in-process tool loop over the same registry with no MCP hop | Phase 3 |
| `ClaudeCodeHeadless` / `CodexExec` (Mode B) | Spawn the user's subscription CLI headlessly | **Not built.** Revisited only after written confirmation from Anthropic/OpenAI (Ruling 6). If ever built, it needs an owned cwd, a never-`--bare` rule and the P08 supervisor annex. |
| `CodexAppServer` | `codex app-server` | Deferred (experimental upstream) |
| `SiwcResponses` | Sign in with ChatGPT | Only if the license qualifies (owner **Q1**, Ruling 5) |
| `Local` | — | Future |

**Where it lives:**

- In the MVP, only availability detection, `ExecEnv`/`PathMapper` (`aero-platform`) and assisted launch (desktop app) are implemented.
- `run_task` adapters arrive in Phase 3.
- No `aero-agents` crate exists until Phase 3 justifies one (7-crate rule, C22).

**Sessions and continuation (brief §52):**

- **AeroDirector is the source of truth.** Continuity lives in AeroDirector's task, draft and activity records, not in a CLI conversation. Every brief tells the agent to re-read state through tools.
- **MVP (Mode A and assisted launch): no automatic session capture.** AeroDirector does not own the CLI process, so it does not record or resume CLI session ids. Continuing work is a **human-controlled** step from the task card:
  - **Same client.** The user (or the user's existing CLI session) keeps using the same `task_id`. The task and its draft are already owned by that grant, so nothing moves.
  - **Another client or a new launch.** The user clicks *Continue in…* and picks a connected client. AeroDirector, acting as the user, creates a new task under **that client's grant** and a new draft owned by `(that grant, new task)` that holds a copy of the old draft's changes on the same `base_rev`. The old draft is marked *superseded*. The hand-off brief names the new `task_id` and `draft_id`, and assisted launch can open the client with it. The new agent can therefore edit and submit the draft it was handed, and nothing else.
  - **New conversation** is one click away and always starts a fresh task.
- **Phase 3 (AeroDirector-owned provider processes):** automatic session capture. A session is stored as `{project, provider, env, executable+version, provider_session_id}` and resumed **by exact id**, never by `--continue` or `--last`.

## 8. Failover (brief §53)

- **The invariant.** Committed revisions and drafts live in AeroDirector, so a provider failure never loses edits.
- **MVP (Mode A).** AeroDirector does not see the CLI's limit errors. When a task goes idle with an open draft, the task card offers:
  - **Continue in Codex or Claude Code:** performs the human-controlled hand-off in §7 (a new task and a correctly owned copy of the draft under the target client's grant), generates the hand-off brief (request + draft diff summary + activity summary + the new `task_id` and `draft_id`, never a transcript dump), and offers assisted launch of the other CLI;
  - **Continue manually:** opens the draft in Review-only mode or discards it.
- **Phase 3 (in-app providers).**
  - `LimitReached` / `AuthRequired` / `Error` map to a banner: *Claude unavailable — limit reached · [Retry] [Switch to Codex] [Continue manually]*.
  - The new provider starts its own session, seeded with the hand-off brief.
  - Claude limit errors come from `system/api_retry.error` and Codex limit errors from `turn.failed` / app-server `account/rateLimits/read` (R-AI §5.1). These are re-verified when Phase 3 starts.

## 9. Beat detection plan (Phase 4; brief §18)

- **Licensing (R-DJI §C.4).** aubio (GPL-3), Essentia (AGPL-3), madmom models (CC BY-NC-SA), qm-dsp, BTrack and bliss-rs are all **banned** from the default build (Ruling 5).
- **Baseline: Rust DSP in a worker.**
  1. FFmpeg decode → mono 22.05 kHz.
  2. STFT → log-mel spectral-flux onset envelope.
  3. Tempo via autocorrelation/tempogram (prior about 120 BPM).
  4. Ellis dynamic-programming beat tracker.
  5. Downbeat guess from bar-phase accents.
  6. Sections and "drops" from RMS + spectral novelty (Foote checkerboard).
  7. Energy curve.
- **Optional model:** **Beat This!** (MIT code and weights) via ONNX for accurate downbeats. Its ONNX export and Rust spectrogram front end are UNVERIFIED (Phase 4 spike).
- **Output:** a beat grid stored as markers of `kind: beat|downbeat|section|drop` with confidence, cached by `(content_id, analyzer@version)`. Snapping to beats is a timeline option.
- **Accuracy:** gated on a small, permissively licensed music set before Auto Edit relies on it.

## 10. Auto Edit styles as structured strategies (Phase 4; brief §19, §33)

**Pipeline:** Auto Edit is a **deterministic planner** that builds a draft from L2–L4 segments and the beat grid. An agent can optionally refine the result through the normal draft tools. It never picks random clips, and the result is always a draft that a human accepts.

**`StyleStrategy`.** A style is versioned data (`style.cinematic@1`), not code. It is inspectable by agents and editable as "Custom". Its fields:

| Field | Meaning |
|---|---|
| `shot_len` | Target distribution (min / median / max seconds) and its relation to the beat grid |
| `beat_align` | `none` / `soft` (cuts within ±2 frames of a beat when cheap) / `hard` (cuts on beats; downbeats for section changes) |
| `movement_prefs` | Weights per movement class |
| `quality_floor` | Minimum L4 quality |
| `structure` | Ordered slots, e.g. `[opener, build, hero, release, closer]` with constraints |
| `transitions` | Allowed palette with weights |
| `speed_policy` | Constant only / ramps allowed (needs the Phase 2 engine) |
| `color_preset` | Optional basic-node preset |
| `aspect_policy` | 16:9 / 9:16 / 1:1 + reframing mode (brief §34) |
| `music` | Required / optional; drop handling |
| `variety` | Penalty on near-duplicates (pHash / embedding) and on repeated movement classes |

| Style | Key parameters (directional; tuned on the corpus) |
|---|---|
| **Cinematic Flight** | Long shots (median about 4–6 s), soft beat align, reveals/orbits/landscapes weighted up, crossfades and dips, gentle grade preset |
| **Travel** | Medium pacing, variety across locations (GPS clusters), story structure `establish → places → people/details → close` |
| **Action** | Short shots (median about 1–2 s), hard beat align, ramps around drops (Phase 2 engine), hard cuts, high-energy movement weighted up |
| **FPV** | Keep continuity: prefer long continuous segments and fly-throughs, penalize chopping, cuts only at motion-matched points |
| **Landscape** | Slow pace, wide compositions, top-down and pan weighted up, minimal transitions |
| **Real Estate** | Fixed slots `establishing → location context → approach → property reveal → orbit/details → pull-away close`, steady speeds |
| **Social** | 9:16, hook ≤1.5 s, fast pacing, mobile-safe-area titles, intelligent reframing (keyframed crop / blurred background / letterbox; never blind center crop) |
| **Custom** | A natural-language brief compiled by an agent into a `StyleStrategy`, shown to the user before planning |

## 11. Privacy (brief §22)

- **Local by default.** Original media, proxies, preview renders, final exports and the project DB stay on the PC. No AeroDirector tool returns any of these files.
- **What can leave,** only as tool results to the connected client, which may forward them to its provider ([MCP_DESIGN.md §7](MCP_DESIGN.md)):
  - **metadata**, under the metadata policy: GPS rounded to about 1 km, no serials or home point, filenames without directories, plus timeline JSON, diffs and lint results. Every metadata result is recorded in the ledger;
  - **preview pixels**: size-capped JPEG contact sheets and frames, under consent (**Ask once per task** by default, stored with the task and not reset by a reconnect; or Always or Never) and the image budget. Each transfer is recorded in the ledger with thumbnails.
- **How it is shown:** the top-bar indicator, which shows metadata and pixels separately, and the Activity ledger ([UI_UX.md §8](UI_UX.md)).
- **The boundary is stated honestly:** the external CLI's own file and network tools are outside AeroDirector's control (C20).
- **Phase 3 API-key providers** reuse the same egress gates and ledger, because their tool loop calls the same registry.
