# AeroDirector project format

Contract from [C01–C06](proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), amended by [Rulings 2–4](proposal/POLLY_SYNTHESIS.md). The on-disk schema is planning, not a shipped format.

## Folder and ownership

```text
Iceland 2026.aerodir/                folder, opened through project.aerodir
  project.aerodir                   small JSON manifest: format_version,
                                   project_id/name, app_version/created,
                                   media roots, optional cache override
  project.db                       authoritative SQLite store
  project.db-wal / project.db-shm   transient SQLite companions
  project.lock                     OS lock; diagnostic metadata at offset 4096
  assets/luts/<sha256>.cube         copied user assets
  assets/fonts/<sha256>.<ext>       copied/licensed project fonts
  exports/                         default user-selected output root
  previews/                        disposable revision/plan-keyed renders
  logs/                            sanitized, rotated job logs
  backups/                         consistent SQLite online backups

%LOCALAPPDATA%/AeroDirector/
  settings.json / capabilities.json
  MediaCache/                      configurable global derived cache + index
  lut-library/ / models/           user LUT mappings / later pinned models
  agent-workdirs/ / logs/
```

Originals and DJI sidecars are external read-only references, even if physically inside a project/cache root. Project assets use SHA-256; full media content identities use BLAKE3. Secrets live in Windows Credential Manager, never the manifest/database. Project-local caches are optional derived data; deleting them cannot change edits. [OutputCapability](SECURITY.md#source-file-protection--c18) owns creation/publication/deletion.

## SQLite schema areas and state domains

| Domain | Planned areas | Revision/undo policy |
|---|---|---|
| Editable | `branches`, `revisions`, `transactions`, Commands/Ops/inverses/footprints; full JSON `snapshots`; timeline tracks/items/transitions/markers; sequence settings; interpretation overrides; manual footage ratings and pick/reject selections; asset hash references | Branch-local, revisioned and undoable. |
| Registry | `media`, stream/probe metadata, locator/content identities, source generations, paths/roots, relink history, DJI claims/provenance and raw or registered `RecordedTelemetry` | Project-global, audited, not undoable. |
| Derived | proxies/thumbnails/waveforms/analysis, `DerivedTelemetry` computations, capabilities, jobs and outbox | Never advances editable head; emits status events. |
| Control/audit | drafts/ownership/tasks, receipts, undo/redo stacks, grant/task budget and consent references, tool audit/egress ledger | Durable control state; excluded from editable snapshots. |

Raw and registered `RecordedTelemetry`, including recorded-channel presence and summaries, remain audited Registry data; `DerivedTelemetry` stores recomputable derived channels and analysis. Manual W2 review is editable and undoable through Commands; derived AI labels cannot overwrite it. Per-project trusted-mode settings are durable human-controlled policy, not agent-editable branch state; they default off and never enter draft acceptance. Ask consent is persisted with its task, so reconnect does not reset the decision.

The global cache index separately stores artifact keys, strong/provisional aliases, file IDs, leases and LRU metadata. Snapshots contain **all editable state**, including interpretation and immutable asset references. Derived normalization measurements are cached separately; editable normalize intent references them by their measurement key. A job manifest pins branch@revision, snapshot hash, each media source generation and locator/content ID, LUT/font hashes, node/engine/FFmpeg/encoder-route versions and settings. A changed pin at job start fails `SOURCE_CHANGED`.

## Exact time model (Ruling 3 / C01)

Sequence positions persist as `SeqTime(i64 flicks)`; 1 second = 705,600,000 flicks. Supported rates are exact rationals: 24000/1001, 24, 25, 30000/1001, 30, 48, 50, 60000/1001, 60, 100, 120000/1001, 120, 240 fps. Video item starts/durations are sequence-frame multiples; audio item boundaries are 48 kHz sample multiples (14,700 flicks). Sequence duration is at most 24 hours, keeping sequence values below 2^53 for JSON numbers.

Canonical frame-index and sample-index conversions live in the model API with exact round-trip property tests at every supported rate. A position in one lattice need not lie in the other: A/V sampling uses exact rational conversion and explicit boundary rules. **No floating-point time arithmetic.** Decimal seconds inputs are parsed as exact rationals, snapped to a frame, and report the snap. Sequence rate change is an explicit conform Command that reports re-quantized positions.

Sources retain `SrcTime {ticks: i64, time_base: Rational32}` per stream; source selection never rounds to flicks. At speed 1, media clips use `SourceMap {anchor: SrcTime, offset: ExactTime}`: the anchor preserves the chosen stream's native timebase identity, and `ExactTime {num: i128, den: i128}` is a reduced rational offset in seconds with a positive denominator (zero is `0/1`). At clip-local sequence time `t`, source seconds are `anchor.ticks * anchor.time_base + offset + t / 705600000`. Trims, splits and partial ripple deletes advance the offset exactly; moving or repacking a clip preserves the map. Available source endpoints remain explicit native PTS. Source generation pinning remains the later Registry/store contract. Comparisons use overflow-safe continued-fraction descent rather than overflowing cross-products; checked rational addition rejects intermediate or result overflow with a typed error. Frame selection requires caller-supplied ordered presentation timestamps and an explicit last packet end, with `pts_i <= mapped_time < pts_(i+1)` and no guessed VFR cadence. For A/V, origin is the first presented video PTS after edit lists/skip-samples; preserve audio's offset. Audio-only origin is its first presented sample. Normalize negative/preroll PTS against that origin.

Every range is half-open `[in,out)`. Output frame k samples the sequence at its start `k * frame_duration`; map through the item's time map and select source i where `pts_i <= s < pts_(i+1)`. Last interval ends at last PTS + packet duration, else 1/average frame rate. Playback, export, remap and thumbnails use that containment rule. Native source PTS handles VFR and unusual timescales without frame-rate guesses.

Agent/UI schemas distinguish `SeqTimeArg` and `SrcTimeArg` (`frames | tc | seconds`); frame indices refer to their respective domains. Return frames/timecode and audio-bearing sample positions. 29.97/59.94 default to drop-frame display; embedded source tmcd is display metadata, never identity. Source ticks, both exact offset components and other potentially >2^53 fields serialize as canonical decimal strings, including in generated TS types; sequence flicks serialize as bounded numbers.

## OTIO-shaped editable model

Tracks hold Clip/Title/Gap items and transitions with explicit handles. Clip source range and media available range follow OTIO; transitions overlap neighbors without lengthening the track. Source out is derived from source in plus the time-map integral. Magnetic video track V1 has no implicit gaps/overlaps; other tracks allow free placement. This is Command policy, not a separate model.

Versioned effect graphs exist from v1; the validator permits only a linear single-input chain. Node parameters/keyframes and interpolation have one engine definition. Constant rational speed and high-rate conform ship in MVP; reserved speed-curve, reverse and freeze-frame Commands are rejected with `UNSUPPORTED_COMMAND` until Phase 2. Ducking is also Phase 2. Phase 2 OTIO JSON export needs no C++ OTIO dependency: map rational ranges, generate gaps, emit `LinearTimeWarp`, and preserve unsupported color/effects/ramps in `metadata.aerodirector` with an explicit loss report. Use original media references only in the user-requested interchange artifact. OTIO import is deferred.

## Revisions, undo and drafts

Commands compile to Ops, inverses and `(entity,field)` read/write footprints including `layout(track_id)` tokens. Store intent as well as compiled effects. Append transactions and periodic full editable snapshots; revision IDs identify editable state, not proxy/job readiness.

Per-branch undo/redo stacks contain eligible edit/accept/revert transaction IDs. Undo appends an inverse transaction and moves the original ID to redo; redo reapplies it; a new eligible edit clears redo. Accepting a draft is one undo step. Revert-to-revision constructs a whole-state draft against current main for human review; selective revert is Phase 2.

**MVP strict accept:** inside the actor transaction, require `main.editable_head == draft.base_rev`. Commit exactly the Ops compiled against that base. If stale, offer **Regenerate** on current main or **Review only** for A/B. Never replay stale compiled Ops, silently overwrite, or accept an unchecked subset. Only the human UI can accept.

Conservative rebase into a **new** draft is a V2 stretch goal, first cut if late. If built, exclude commands whose read/write footprints overlap main changes and transitively exclude their dependents; recompute/review **current main → new draft**, then apply the same strict accept test. Partial acceptance requires that recomputation; no unchecked “accept the rest.” Footprint completeness and the three conflict scenarios in **SP-09** gate the stretch feature, not MVP exit.

### Pure prepared history prototype (SP-09 slice 2b)

`aero-core::history` exposes `Branch::prepare_execute`, `prepare_undo`,
`prepare_redo`, `prepare_accept`, `Draft::prepare_execute` and `Draft::prepare_apply` (atomic batch, below). They compile
Commands against private working copies and return opaque `PreparedBranch` /
`PreparedDraft` objects. Read-only accessors expose transaction kind, expected
state/head/identity/hash, effects, inverses and complete intended next state
including ordered stacks. Preparation leaves the live snapshot and history
unchanged. `prepare_undo`/`prepare_redo` take the current `MediaRegistry` and
validate the candidate next state, because Registry is project-global and
non-undoable (ADR 0032); restoring a clip against deleted or shortened media
returns a typed `HistoryError::Invalid` and leaves the branch unchanged.
`publish(&mut prepared)` installs that next state once, rejecting stale state,
another target instance (including equal-state clones/restores), and a second
publication atomically. Revision increments use checked `u64` arithmetic and
exhaustion returns a typed error. Existing in-memory convenience
`execute`/`undo`/`redo`/`accept` methods only wrap preparation and publication
and now pass the registry to undo/redo paths.

The future actor must keep the registry/source-generation snapshot unchanged
between prepare and publish. The pure core validates against the registry the
caller supplies at preparation time; it cannot detect a registry change that
occurs between prepare and publish. Rejected history must not be silently lost:
the live stacks remain intact and the caller can retry after restoring or
re-importing media.

The future actor must keep the same target under its exclusive single writer,
prepare, durably commit effects/inverses + next head/stacks + receipt + outbox in
one SQLite transaction, then publish snapshots/events and acknowledge. On failed
commit it drops the preparation. Publication failure after commit is an actor
ordering fault requiring recovery, never permission to acknowledge or apply the
prepared effects elsewhere. This prototype has no SQLite, actor, receipts,
outbox, IO or durable-commit proof. Human authorization of draft acceptance stays
at the actor/UI boundary; the pure core enforces strict head, branch identity,
base hash, nonempty draft and exact result checks, making acceptance one undo
step. Registry/Derived are outside exported editable/control state and never
advance this editable head.

`BranchState` and `DraftState` are versioned serializable control-state envelopes
(`HISTORY_STATE_VERSION = 2`, independent of editable snapshot schema v2; see
*State versions* below). Revision numbers serialize as canonical decimal strings
to preserve full `u64` values. Branch state includes `BranchId`, project, head and oldest-first undo /
next-redo-last stacks. Draft state includes `DraftId`, base branch/revision/hash,
full base project, working project, draft-local head and ordered compiled edits.
Actor-minted branch IDs must be unique within their project. `Branch::new` is a
single-main convenience deriving identity from project ID; multi-branch callers
use `with_id`. Private runtime instance tokens are separate from these persisted
IDs and are never serialized. Cloning or restoring creates a fresh publication
target; outstanding preparations cannot cross that boundary.

`Branch::restore(state, registry)` normalizes the version (below), validates the current snapshot, walks undo
inverses back through every preceding valid snapshot, recompiles each stored
Command intent and checks its exact Ops, then walks redo in actual application
order with the same checks. `Draft::restore(state, &owner_branch, registry)`
validates the base identity/hash/revision and both snapshots, replays all command
intents and compares the complete result. It binds the draft to the restored
owner instance. A stale draft remains restorable for review but cannot be
accepted. Unsupported versions, malformed snapshots/maps/media references,
inconsistent stacks/intents/Ops/base hashes and impossible revision counts
return typed errors; history is never silently discarded. Validation includes
media referenced only by preceding snapshots or redo. Restore checks structural
consistency, not authenticated ownership or provenance of an untrusted store;
provider grants and project store access belong to the future actor.

#### Atomic draft batch (`timeline_apply` core)

`Draft::prepare_apply(expected_rev, Vec<Command>, &MediaRegistry)` applies 1–50
Commands as **one** draft transaction and one draft revision (`Draft::apply` wraps
preparation and publication). Check order: batch size (`BatchError::Empty` /
`TooMany`), `expected_rev == draft.head()` (`StaleRevision`), checked `head + 1`
(`RevisionExhausted`), then Commands in order. Each Command compiles against the
state produced by its predecessors (progressive compilation, so a later Command
may refer to a clip an earlier one created), is applied and validated against the
supplied `MediaRegistry`; the first failure returns `BatchError::Command { index,
error }` with a zero-based index and the typed `CommandError`. Nothing is
mutated on failure: the live draft is untouched and no preparation exists. Each
Command keeps its own `NoChange` rule; there is deliberately **no** per-batch
net-identity rejection, so `[add_clip, remove_clip]` succeeds with an unchanged
snapshot and two Ops. The stored transaction is
`Intent::EditBatch { commands }` (JSON `{"kind":"edit_batch","commands":[…]}`)
with the concatenation of the per-Command Ops as effects, so the inverse is the
usual reversed list. Revisions and sizes use checked arithmetic; time overflow
inside a Command surfaces as that Command's `CommandError::Overflow`.

`Draft::prepare_execute` and `Branch::prepare_execute` are unchanged and still
store the legacy single-command `Intent::Edit`. A one-Command batch has the same
effects and snapshot as `prepare_execute` but is stored as `EditBatch`.

`prepare_accept` flattens `Edit` and `EditBatch` intents **in draft order** into
the single `AcceptDraft { commands }` main transaction (one strict undo step), so
`EditBatch` never appears in Branch history. A draft containing any other intent
is rejected (`AcceptError::InvalidDraftIntent`).

Restore of a draft re-validates every `EditBatch`: 1..=50 commands
(`RestoreError::BatchSize`), progressive recompilation against the supplied
registry (`BatchCommand { index, error }`), and exact equality of the stored Ops
with the concatenated compiled Ops (`Inconsistent("intent/effect mismatch")`),
which catches reordered, dropped, edited or duplicated Commands and Ops. The
draft revision count must still equal the number of transactions. Branch restore
rejects `EditBatch` in either stack. Publish guards are unchanged for batch
preparations (`AlreadyPublished`, `WrongTarget`, `Stale`).

#### State versions

`HISTORY_STATE_VERSION` is **2**; exports are always v2. v2 differs from v1 only
by permitting `EditBatch` in Draft history. `BranchState::normalize` and
`DraftState::normalize` are pure and lossless: v1 becomes v2 with every other
field unchanged, v2 is returned as is. `restore` calls it first, so v1 Branch and
Draft states restore and re-export as v2 (golden fixtures
`crates/aero-core/tests/fixtures/*_v1.json` were produced by the v1 code). A v1
state containing `EditBatch` is rejected
(`RestoreError::BatchIntentInLegacyVersion`); versions other than 1 and 2,
including newer ones, return `UnsupportedVersion`. History is never silently
discarded, and `deny_unknown_fields` is unchanged on every persisted type.

**Old-reader limitation.** Readers built before this change accept only
version 1 and have no `edit_batch` variant. Because serde deserializes the whole
envelope before `restore` checks its version, an old reader that meets a v2 draft
containing `EditBatch` fails with an untyped serde "unknown variant" error, not
`UnsupportedVersion`. A v2 state with no batch intent is rejected by an old
reader's version check. Neither case silently loses data, but old readers do **not**
return typed batch errors. Forward compatibility is not promised: downgrade
requires exporting before upgrading or discarding drafts that hold batches.
The durable store must record the control-state version and gate opens on it.

## Mutation receipts and durable jobs

Every mutating tool and job start requires a ≤64-character `request_id`, unique per task; UI uses minted IDs through the same path. Persist `receipts(grant_id,task_id,request_id,input_digest,target,result_json,txn_id|job_id,created_at)` in the transaction containing the effect. Matching retry returns the saved result **before** revision/other preconditions; digest mismatch returns `REQUEST_ID_REUSED`. Draft edits require `draft_id` and `expected_rev`; create cannot require a nonexistent draft ID, and job tools carry their explicit target/ownership handles. Among MCP tools only V1 `task_start` creates tasks; the human UI may also create a task under a chosen grant for assisted launch or a *Continue in…* hand-off. Its `request_id` uses the per-grant bootstrap receipt namespace: create the task and receipt atomically and return `task_id`; retry with the same ID resolves that receipt before allocating another task. `draft_create` requires that existing `task_id` and atomically creates only its owned draft and per-task receipt (see [MCP task lifecycle](MCP_DESIGN.md#23a-tasks-v1) and [idempotency contract](MCP_DESIGN.md#24-idempotency-c03)). `task_get` returns the persisted task state, type, remaining budgets, consent and open drafts after reconnect. `request_get_receipt` supports recovery. Keep receipts through task lifetime +30 days and at least the draft lifetime.

Atomic commit includes head + Ops/inverses + receipt + required jobs as pending outbox rows. Dispatcher starts jobs after commit; on open, reconcile pending/running jobs and owned partial outputs before retrying. Publish ArcSwap snapshots/events only after success. Loss of a reply after commit is recovered by its receipt, not by inferring from stale revisions.


### Pure SP-09 receipt policy prototype

`aero_core::receipts` implements typed request identity and retry lookup only.
`RequestId` accepts 1–64 Unicode scalar values (at most 256 UTF-8 bytes), rejects
Unicode controls and format/bidi characters (category Cf), and never trims, case-folds or normalizes identity. Bootstrap
scope is `(project, grant)`; edit scope is `(project, grant, task)`. The project
scope is implied by the per-project database. IDs are
identifiers, not authentication grants. `Request::task_start` resolves an
omitted type to `footage_search`; `Request::timeline_apply` carries a draft,
expected revision and 1–50 existing typed Commands. No raw Ops, JSON input,
job kinds, paths or process fragments are accepted. Unsupported operations
and unsupported task types are refused. Task-start titles have a prototype
transport bound of 256 Unicode scalar values without controls; this is not a
new authority or task-budget policy. Media-clip source data is validated on
construction and restore: offsets must be reduced with a positive denominator and
time bases valid, so equal values always yield the same digest (non-canonical
values are rejected, not normalized).

The BLAKE3 input digest uses `aerodirector/mutation-input/v1\n` plus a versioned,
compact typed JSON envelope. Declaration field order is fixed, there are no
unordered maps, and command order is significant. It includes scope, request
ID, operation, target and semantic inputs, including expected revision.
Revisions, sequence times and reorder indices in the receipt wire format are
canonical decimal strings (`to_index` as a `usize` decimal string is technically
platform-width dependent, which is fine for our x64-only target); nested native ticks and exact offsets retain their
existing decimal-string encoding. This differs from the MCP/Command JSON wire
format, so any Command field changes require a digest version bump.
The typed command wire adapter does not
compile or apply edits. A versioned `Receipt` stores the typed request, digest
and bounded `SavedEffect`; restore recomputes the digest and validates effect
kind, task type or draft target and checked next revision. Note that the effect
invariant `rev == expected_rev + 1` assumes exactly one draft revision per
`timeline_apply` batch; any future draft-rev model changing this must bump `RECEIPT_VERSION`.
This provides
structural consistency, never proof that an effect committed or authorization.

The future actor must **authorize and check grant revocation first**, then call
`lookup_after_authorization`. Matching saved input returns `Replay` before
mutation revision/precondition checks; no receipt returns `Execute`. Same ID
and changed target, Commands or expected revision returns `RequestIdReused`;
a supplied row from another scope/key is rejected rather than exposed. The
bootstrap effect returns the saved task handle without allocating a task.
Effects are projected handles only, not the final MCP response/budget model.

There is no persistence, ledger, actor, auth enforcement, outbox, timestamp or
retention implementation. Atomic effect+receipt storage, commit/disconnect/
restart races and task+30-day/draft-lifetime retention remain SP-09 gates.
Receipts are control state outside editable snapshots and undo (ADR 0032).

## Autosave and crash recovery

Use `journal_mode=WAL`, `synchronous=FULL`, `wal_autocheckpoint=0`; actor idle ≥2 s or WAL >64 MiB triggers PASSIVE checkpoint, close triggers TRUNCATE. Each committed edit is autosaved. Acknowledged edits survive app crash and power loss on local NTFS storage honoring flushes. A future NORMAL mode requires a new ADR and a weaker UI promise. Disk-full/IO failure returns a typed error, publishes nothing and shows **Not saved**.

Hold an exclusive `LockFileEx` byte-0 lock on `project.lock` for the session; explanatory JSON `{pid,instance_id,host,started}` at offset 4096 is not authority. Process death releases the lock; never infer staleness from PID reuse. A second opener routes to the existing window, never creates a second writer.

Refuse network/redirected project volumes. Show a persistent warning for sync folders with Move project and Export sync-safe package (SQLite online backup + manifest/assets, closed and consistent); live-sync of an open project is unsupported. Back up on open and every 30 minutes of activity; retain ten online backups. Recovery verifies store integrity, reconstructs latest editable snapshot/log, checks source pins and reconciles outbox. **SP-09** proves kill/power-cut/disk-full/lock behavior and commit latency.

## Content-keyed cache and relink

Identity tiers are locator `(volume serial,128-bit file ID,size,mtime)` → sampled BLAKE3 `(size + 3×1 MiB + 16×64 KiB stride windows)` → full-stream BLAKE3 `content_id`. Schedule full hash immediately after proxy work on the same volume's budget; page-cache benefit remains **SP-07**. Locator/sample changes increment `source_generation` and invalidate its derived artifacts.

Artifact key: `(content_or_provisional_id,stream_index,timing_map_hash,color_interpretation,artifact_kind,params_hash,generator_version)`. Provisional artifacts use locator/sample namespace. Full verification promotes index aliases to `cid:` without rewriting bytes. Only strong matches authorize cross-file dedup, cross-project reuse or automatic relink acceptance. Leases protect running jobs/other projects from eviction; publication and simultaneous generation are atomic; cache clear targets only indexed owned file identities.

Relink searches saved relative/absolute roots and candidate fingerprints. A user-selected weak candidate may play with **Verifying**; full hash confirms it or returns it offline with an alert. Relinked media needs strong verification for normal export. An unchanged imported locator is sufficient under C06's tiered contract; otherwise show Verify sources / Export anyway as an explicit human override. Overrides pin the newly chosen generation and never permit a source changing during a job. MCP cannot silently bypass that confirmation.

## Versions and migrations

Manifest format version and snapshot schema version are explicit. Pure `vN → vN+1` migrations have golden fixtures; create a consistent backup first, migrate transactionally, write a new checkpoint, archive older Ops from replay, reset undo/redo and tell the user. Refuse newer schemas, never silently downgrade. Agent input rejects unknown fields; persisted unknown fields pass only through deliberate migrations. Keep old node versions available so unchanged projects retain render behavior.

## Pure-core snapshot prototype (SP-09 slice 2a)

The current `aero-core` prototype writes schema 2 as compact JSON
`{"schema_version":2,"project":...}`. Deterministic field order and ordered ID maps
remain unchanged; BLAKE3 hashes use domain `aerodirector/editable-snapshot/v2\n`.
The old slice-1 bare project JSON and unsupported version envelopes are rejected.
There is no persisted project store yet, so no migration ships in this slice. A
future persisted migration must explicitly turn `src_in` into an anchor with
zero offset and meet the migration/backup gates above. Snapshot parsing checks
shape/version; callers must validate project invariants against the Registry
before using decoded editable state. Malformed maps and arithmetic overflow
are typed validation/Command errors; rejected edits leave branch head, hash
and both history stacks unchanged. This prototype implements speed 1 only.
