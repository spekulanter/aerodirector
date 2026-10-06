# SP-09 slice 1: pure timeline core model

Status: **first slice of SP-09 only.** It covers the pure `aero-core` model. It does not cover the
store, durability or concurrency gates of [ROADMAP SP-09](../ROADMAP.md#phase-0--prove-the-boundaries).
Branch `spike/sp-09-core-model`.

## What exists

- **Cargo workspace.** The root `Cargo.toml` uses resolver 3 and edition 2024. `rust-toolchain.toml`
  pins stable 1.99.0 with rustfmt and clippy. The only member so far is `crates/aero-core`. The
  other six packages in [ARCHITECTURE](../ARCHITECTURE.md#seven-crate-rust-workspace) slot in as
  members. Workspace lints deny `unsafe_code` and `clippy::float_arithmetic`. `aero-core` adds
  `#![forbid(unsafe_code)]`.
- **`time`** (ADR 0003):
  - Sequence time is `SeqTime(i64)` in flicks (705,600,000/s), capped at 24 h, which is below 2^53.
  - The supported frame rates are the 13 whitelisted rationals from PROJECT_FORMAT. They include
    23.976, 24, 25, 29.97, 30, 50, 59.94, 60 and 120 fps, plus 48, 100, 119.88 and 240 fps.
  - The supported sample rates are 44.1, 48 and 96 kHz.
  - A frame and a sample are each a whole number of flicks, so index↔flick conversions are exact.
  - The sample index is `ceil(t / sample_flicks)` (VIDEO_ENGINE A-2). Per-frame sample counts come
    from absolute endpoints.
  - Source time is `SrcTime { ticks, time_base: Rational32 }`. Exact comparisons go through
    `cmp_fractions`, a continued-fraction descent that never forms a cross-product, so it cannot
    overflow for any i128 input. They return `None` for a non-positive time base. Ticks serialize
    as canonical decimal strings.
  - A sequence offset converts to source ticks only when the result is exact. Otherwise the result
    is `None`; it is never rounded.
  - All ranges are half-open.
- **`ids`.** Typed `ProjectId`, `TrackId`, `ClipId`, `MediaId` and `DraftId`.
  - They serialize as `<prefix>_<16 hex>`, and parsing is strict.
  - The caller mints IDs and passes them inside Commands. This keeps compilation pure, and redo and
    draft replay keep the same IDs.
- **`model`.**
  - `Project`: the whole editable state. Every track keeps its items in a `BTreeMap` keyed by
    `ClipId`.
  - MVP layout: V1 (video, magnetic), V2 (video), T1 (title), A1, A2 and A3 (audio).
  - `ClipContent` is either `Media { media, src_in }` or `Title { text }`. Source out is derived as
    `src_in + duration` (speed 1).
  - `MediaRegistry` is the non-undoable Registry view. It is read for validation and is not part of
    the snapshot.
  - `validate` enforces these invariants:
    - no overlaps on any track;
    - V1 is packed from 0 with no gaps;
    - video and title boundaries sit on the frame grid, and audio boundaries on the 48 kHz grid;
    - content kind matches the track kind;
    - the media row is well formed: a strictly positive time base shared by both available
      endpoints, and `available_start <= available_end` (`InvalidTimeBase`,
      `InvalidAvailableRange`);
    - the time base matches the media stream;
    - `available_start <= src_in` and `src_in + duration <= available_end`, both checked exactly;
    - durations are positive, starts are not negative, and the sequence fits in 24 h.

  Each violation is a typed `ValidationError`.
- **`command` + `op`** (ADR 0002).
  - The Commands are `AddClip`, `RemoveClip`, `MoveClip`, `TrimClip` (in or out edge),
    `SplitClip`, `RippleDelete` (a range on a magnetic track) and `Reorder` (on V1).
  - On V1, edits ripple: an insert pushes later items, a remove closes the gap, and a trim keeps
    the item's start and shifts later items.
  - `compile` is pure. It emits the Ops `InsertClip`, `DeleteClip` and `UpdateClip { before, after }`
    against a working copy, then validates the result.
  - `CommandError` is a typed enum: unknown track or clip, ID in use, not magnetic, not on a
    boundary, split outside the clip, range inside the clip, `RangeOutOfBounds`,
    `RangeMisaligned`, `SourceTimeNotRepresentable`, overflow, `NoChange`, or a wrapped
    `ValidationError`.
  - Untrusted times use checked arithmetic. A `RippleDelete` range is checked for bounds and frame
    alignment before any arithmetic on it.
  - Every Op checks its exact precondition. `OpGroup::apply` is atomic and rolls back on failure.
    The inverse of a group is its reversed inverse Ops.
- **`history`** (ADR 0004, ADR 0032).
  - A `Branch` holds the head `Rev`, plus undo and redo stacks of `Transaction { intent, ops }`.
  - Edit, undo, redo and accept each advance the head. A new edit clears redo.
  - A `Draft` records `base_rev` and its base hash. Accept is **strict**:
    - It returns `Stale` unless `head == base_rev`, even when main has moved and come back to the
      same hash.
    - It commits exactly the draft's compiled Ops as **one** undo step.
    - On any error, main is left unchanged.
- **`snapshot`.** The canonical bytes are compact serde_json of `Project`. They are deterministic
  by construction: fields in declaration order, `BTreeMap`s with fixed-width keys, no floats, and
  ticks as strings. `snapshot_hash` is BLAKE3 over a versioned domain prefix plus those bytes.

## What is proven (tests)

The gates were run in WSL (Ubuntu 26.04, rustc 1.99.0) with
`CARGO_TARGET_DIR=$HOME/.cache/aerodirector/target-sp09`:

```text
cargo fmt --all --check                              → exit 0
cargo clippy --workspace --all-targets -- -D warnings → exit 0
cargo test --workspace                               → 50 passed, 0 failed
```

The 50 test functions break down as follows:

- 12 unit tests in `src/` (time and IDs).
- 23 example tests in `tests/commands.rs`.
- 4 property tests in `tests/edit_props.rs`.
- 11 property tests in `tests/time_props.rs`.

Each of the **15 property tests runs 1000 generated cases**, which makes 15,000 generated cases per
run. `random_generator_exercises_every_command` adds 1000 more seeded random edit sequences. It
fails if any Command kind commits fewer than 200 times. The tally at the time of writing, as
committed/attempted:

| Command | Committed / attempted |
|---|---|
| add | 3421 / 6490 |
| move | 574 / 1656 |
| trim | 1439 / 2327 |
| split | 980 / 1656 |
| ripple_delete | 218 / 1307 |
| reorder | 219 / 1069 |
| remove | 708 / 708 |
| undo | 4874 / 7955 |
| redo | 2987 / 6556 |

Attempts include boundary-biased "wild" Commands and malformed media, which are meant to be
rejected.

Properties (random histories over all 13 frame rates and a synthetic registry). The generators
are boundary-biased:

- times: `i64::MIN`/`MAX` and their neighbours, ±24 h, and grid points just below the 24 h cap;
- media: an extreme valid row with ticks near `i64::MAX` in a 1001/2e9 time base;
- malformed media rows: 1/0, -1/n and 0/1 time bases, a reversed range, and mixed endpoint bases.

The independent oracle (`check_invariants`) also checks grid alignment from first principles and
the 24 h cap.

| Property | Test |
|---|---|
| Applying a compiled group and then its inverse restores the identical snapshot hash and the identical state | `edits_are_invertible_and_history_restores_hashes` |
| Undo and redo walk through identical hashes; undo-all returns to the initial hash; redo-all returns to the tip | same |
| No V1 overlaps or gaps, no overlaps on any track, and sources stay inside media after every step. An independent oracle checks this rather than `validate` | same, plus `check_invariants` |
| A rejected Command leaves the head and the hash unchanged | same |
| Split followed by undo is the identity. The halves tile the original sequence range and are exactly contiguous in source time | `split_then_undo_is_identity` |
| Strict accept rejects stale drafts and leaves main untouched. Accept adds exactly one undo step, and accept→undo restores the pre-accept hash | `strict_accept_rejects_stale_and_undo_restores` |
| Canonical bytes round-trip byte-exactly with an equal hash | `canonical_bytes_round_trip` |
| Frame↔flick and sample↔flick round-trips; half-open floor containment; ceil and floor brackets | `time_props.rs` |
| Per-frame sample counts sum to the absolute span. The 29.97/48k pattern is 1602, 1602, 1601, 1602, 1601 (8008 per 5 frames, checked over one hour) | `per_frame_samples_sum_to_span`, `ntsc_48k_sample_pattern_is_8008_per_five_frames` |
| Source tick conversion is exact or reports that the instant lies strictly between two ticks | `seq_to_ticks_is_exact` |
| `cmp_exact`, `cmp_exact_plus_seq` and `cmp_fractions` agree with an arbitrary-precision big-integer oracle at full i64 and i128 extremes | `*_matches_bigint_oracle` |
| A non-positive time base yields `None` and is never compared | `invalid_time_bases_are_rejected` |

A sanity mutation check was done by hand. Removing the head check in strict accept, or dropping
the source shift in split, makes the property tests fail. Dropping the V1 trim ripple makes the
example test fail. The property tests allow it, because the broken trims are only rejected.

## Cross-review fixes (Codex review of a70c316)

| Finding | Fix | Regression tests |
|---|---|---|
| **R1 (major).** `cmp_exact_plus_seq` could overflow i128: ticks = `i64::MAX` in a 1001/2e9 base needs about 134 bits | Replaced the cross-products with `cmp_fractions`. The numerator stays below 2^125, and the comparison works on quotients and remainders only, with no floats. Both comparison functions now return `Option<Ordering>` | `extreme_plus_seq_comparison_does_not_overflow`, plus three big-integer oracle properties |
| **R2 (major).** `RippleDelete` computed an unchecked range duration, so `[i64::MIN, i64::MAX)` overflowed | Bounds (`RangeOutOfBounds`) and frame alignment (`RangeMisaligned`) are checked first, then `checked_duration`. `SeqRange::duration` saturates | `extreme_ripple_ranges_are_rejected_without_side_effects` (head, hash and undo/redo depth unchanged), `extreme_times_in_other_commands_are_rejected`. The edit property also asserts unchanged stack depths on every rejection |
| **R3 (major).** Time base positivity was never validated | `MediaInfo::validate` runs before any source comparison, with typed `InvalidTimeBase` and `InvalidAvailableRange` errors | `malformed_media_is_rejected_with_typed_errors`, plus malformed rows in the random registry |
| **R4 (minor).** Generators missed extremes, and the oracle missed grid alignment and the cap | Added boundary-biased `Wild` acts and `Tv` values (raw extremes, near the 24 h cap), malformed and extreme media, and oracle checks for grid alignment and the 24 h cap | `clips_may_end_at_but_not_past_the_24h_cap`, all properties |

## Adopted slice-2 model

These are the reviewer's recommendations, adopted by Polly ruling. Both must land **before Ops
are persisted**. Source mapping is now implemented by slice 2a below; persistence-ready
history is implemented by slice 2b below; durable storage remains a subsequent task.

- **Source time.** A clip's source becomes a native PTS anchor plus an exact rational offset or
  time map.
  - The source frame is selected by `pts_i <= mapped_time < pts_(i+1)`.
  - Trims and splits on the sequence grid preserve the mapping phase instead of snapping the
    source start on its own.
  - This removes the temporary `SourceTimeNotRepresentable` limitation.
- **Persistence-ready history.** Adopted and implemented in slice 2b below: pure
  preparation exposes effects, stack changes and checked next heads, with validated
  branch/draft restore. The SQLite actor can subsequently persist effects, receipts
  and stack changes atomically; that durable implementation remains unproven.

## What is NOT proven yet (later SP-09 slices)

- **SQLite store and durability.** Not covered yet: WAL with `synchronous=FULL`, persisted
  transactions, inverses and snapshots, reopen with an identical hash, 1000 injected kills, VM
  power cut, disk-full "Not saved", lock behavior, and commit p95/p99 latency.
- **Actor and concurrency.** Not covered yet: the single-writer actor thread, the bounded channel
  and `BUSY`, two draft clients and a patch subscriber, the three concurrent conflict scenarios,
  and resync after patch loss.
- **Receipts and outbox.** Not covered yet: `request_id` receipts across commit, disconnect and
  restart, and durable job outbox rows.
- **Not modelled yet:**
  - footprints and the stretch rebase;
  - transitions, markers, effects, speed and conform;
  - gap items on V1, because V1 is currently fully packed;
  - 500-item scale and derived churn;
  - a Windows-native build of this crate. The WSL run passes; the Windows MSVC build is pending
    the Windows toolchain.
- Slice 2a removes the whole-native-tick edit restriction. Rational addition
  still returns a typed overflow error when an intermediate or reduced result
  does not fit i128; it never rounds.

## Slice 2a: exact source mapping

Branch `spike/sp-09-source-map`, stacked on slice 1. Source content now stores
`SourceMap { anchor: SrcTime, offset: ExactTime }`; offset is reduced rational
seconds and both i128 components serialize as canonical decimal strings. At
speed 1, source(local) is native anchor plus offset plus local flicks / F.
Native timebase identity stays explicit. Moving, reordering and ripple placement
preserve source content, while trim-in, split and partial ripple deletion
advance local zero exactly. `SourceTimeNotRepresentable` is replaced by typed
`InvalidSourceMap`; invalid bases/maps/ranges and checked overflow are errors.

`SrcRange` checks exact instant/range containment. `select_source_frame` takes
caller-provided native presentation PTS plus an explicit last packet end; it
validates all intervals and applies half-open selection without guessing VFR
cadence. No decoder, frame store or speed changes were added.

`SeqRange::saturating_duration` names its behavior explicitly; Command arithmetic
uses checked duration. Snapshot schema/domain are version 2 with an explicit
`schema_version`/`project` envelope. Version 1 has no implicit compatibility: the
prototype rejects old bare JSON and unsupported versions. No store migration
is shipped because this slice has no persisted store.

Additional tests in `source_props.rs` use the existing arbitrary-precision
integer oracle independently for mapping, containment, full-i128 comparison
and VFR selection (four properties, 1000 cases each). Example tests cover
preroll, half-open VFR boundaries, final packet end, malformed intervals/maps,
i128 overflow and lossless serialization. `source_commands.rs` runs trim,
split, partial ripple, reorder, move and draft accept/undo/redo over all 13
sequence rates crossed with four source bases (52 combinations), with an
independent offset equality check. It also verifies typed malformed/overflow
rejection preserves head/hash/undo/redo and schema-version refusal. Existing
random edit/inverse/history coverage and command tallies remain in place.

Validation evidence for the recovery copy (WSL pure logic only; coordinator
repeats gates after applying patches):

```text
CARGO_TARGET_DIR=/tmp/aerodirector-sp09-source-map-target cargo fmt --all --check
CARGO_TARGET_DIR=/tmp/aerodirector-sp09-source-map-target cargo clippy --workspace --all-targets --offline -- -D warnings
CARGO_TARGET_DIR=/tmp/aerodirector-sp09-source-map-target cargo test --workspace --offline
```

All three recovery commands above exited 0: **60 test functions passed**
(12 unit, 23 command examples, 4 edit properties, 3 source command examples,
7 source tests and 11 time properties). The 19 properties total **19,000
generated cases** per run, plus 1000 deterministic random edit histories and
52 explicit phase combinations. Latest deterministic committed/attempted tally:
add 3420/6490, move 584/1673, trim 1625/2351, split 1297/1678,
ripple-delete 237/1307, reorder 246/1096, remove 717/717, undo 4957/7955,
redo 3012/6556. No Windows/media/store durability gate or full SP-09 pass is
claimed here.

## Dependencies and licenses

All are permissive. There is no GPL, AGPL or non-commercial code. Where a crate offers a choice,
the license we rely on is in **bold**.

Runtime and build dependencies (Linux and `x86_64-pc-windows-msvc` trees are identical):

| Crate | Version | License |
|---|---|---|
| blake3 | 1.8.7 | CC0-1.0 OR **Apache-2.0** OR Apache-2.0 WITH LLVM-exception |
| serde, serde_core, serde_derive | 1.0.229 | MIT OR Apache-2.0 |
| serde_json | 1.0.151 | MIT OR Apache-2.0 |
| thiserror, thiserror-impl | 2.0.21 | MIT OR Apache-2.0 |
| arrayvec | 0.7.8 | MIT OR Apache-2.0 |
| constant_time_eq | 0.4.2 | CC0-1.0 OR MIT-0 OR **Apache-2.0** |
| cpufeatures | 0.3.1 | MIT OR Apache-2.0 |
| cfg-if | 1.0.5 | MIT OR Apache-2.0 |
| itoa | 1.0.18 | MIT OR Apache-2.0 |
| memchr | 2.8.3 | Unlicense OR **MIT** |
| zmij | 1.0.23 | MIT |
| cc (build) | 1.6.0 | MIT OR Apache-2.0 |
| find-msvc-tools (build) | 0.1.14 | MIT OR Apache-2.0 |
| shlex (build) | 2.0.1 | MIT OR Apache-2.0 |
| proc-macro2 (build) | 1.0.107 | MIT OR Apache-2.0 |
| quote (build) | 1.0.47 | MIT OR Apache-2.0 |
| syn (build) | 3.0.6 | MIT OR Apache-2.0 |
| unicode-ident (build) | 1.0.26 | (MIT OR Apache-2.0) AND **Unicode-3.0** |

`unicode-ident` is a compile-time dependency of the proc macros and is not linked into binaries.
Unicode-3.0 is a permissive OSI license, but it is not on the
MIT/Apache-2.0/BSD/ISC/Zlib list, so it is recorded here for the license audit. It is unavoidable
with serde_derive and thiserror.

Dev-only dependencies (tests):

| Crate | Version | License |
|---|---|---|
| proptest | 1.11.0 | MIT OR Apache-2.0 |
| rand, rand_core, rand_chacha, rand_xorshift | 0.9.5 / 0.9.5 / 0.9.0 / 0.4.0 | MIT OR Apache-2.0 |
| ppv-lite86 | 0.2.21 | MIT OR Apache-2.0 |
| getrandom | 0.3.4 | MIT OR Apache-2.0 |
| libc | 0.2.190 | MIT OR Apache-2.0 |
| bitflags | 2.13.2 | MIT OR Apache-2.0 |
| num-traits | 0.2.19 | MIT OR Apache-2.0 |
| autocfg | 1.5.1 | Apache-2.0 OR MIT |
| regex-syntax | 0.8.11 | MIT OR Apache-2.0 |
| unarray | 0.1.4 | MIT OR Apache-2.0 |
| zerocopy | 0.8.59 | BSD-2-Clause OR Apache-2.0 OR MIT |

proptest is built with `default-features = false, features = ["std"]`, which drops the
fork and tempfile dependencies.


## Independent receipt policy preparation (source-map base)

This pure slice at source-map checkpoint `785c98e` adds validated request IDs,
project/grant bootstrap versus project/grant/task namespaces, typed task-start
and draft-edit input, versioned domain-separated digests, bounded effect
handles and retry-first lookup. Restore rejects unsupported versions, digest
mismatch, inconsistent effect/target/revision and malformed transport inputs.
It uses existing serde/BLAKE3 and typed Commands, without a prepared-history
API dependency or new dependencies. See the prototype contract in
[PROJECT_FORMAT](../PROJECT_FORMAT.md#pure-sp-09-receipt-policy-prototype).

Authorize before receipt lookup; matching replay precedes mutation preconditions.
No SQLite, in-memory dedup ledger, task allocation, edit compilation, actor,
auth enforcement, outbox, expiry or restart/durability proof is implemented.
Receipts remain non-undoable control state. Saved effects are typed handles,
not complete MCP result payloads or budget-policy enforcement.

Tests include a manually specified canonical-byte/digest oracle, reordered
JSON field normalization, all seven Command wire roundtrips, command-order
and argument/source-map sensitivity, large integer strings, Unicode identity,
namespace/key isolation, bootstrap handle reuse, changed expected revision,
strict malformed record restore, operation/target/revision/overflow rejection,
and one independent 1000-case retry/restore property. Pure WSL validation only;
Windows/store/authorization/concurrency/retention gates remain unverified.


Receipt validation also rejects media-clip source data that is not canonical
(unreduced or non-positive-denominator offsets, invalid time bases) and request
IDs containing Unicode controls or format/bidi characters. The effect invariant
`rev == expected_rev + 1` assumes one draft revision per `timeline_apply` batch
(MCP section 5.5); the future draft-revision model must match it or bump
`RECEIPT_VERSION`. Any `Command` field change requires a `DIGEST_VERSION` bump.

Validation after the review fixes and merge with main: see the pull request for
exact gate commands and counts (WSL `aero-core` plus native Windows workspace).
The coordinator must obtain an independent re-review. No full SP-09 pass is claimed.

## Slice 2b — prepared publication and validated restore

This pure follow-up implements the adopted history direction without adding IO,
SQLite, actors, receipts, outbox, dependencies, media processing or UI. Its parent
is slice 2a source mapping; parent review changes require rebase/revalidation.

`Branch::prepare_execute/prepare_undo/prepare_redo/prepare_accept` and
`Draft::prepare_execute` return opaque single-use prepared objects. Accessors
provide `PreparedKind`, full expected state (identity/head/hash), immutable
intended next state including stack changes, effects and inverses. `prepare_undo`
and `prepare_redo` take the current `MediaRegistry` and validate the candidate
next editable state; restoring or reapplying a clip against deleted or shortened
media returns a typed `HistoryError::Invalid` and leaves the branch unchanged.
`publish` checks a private per-instance token and exact expected control/editable
state before atomically installing the checked next state. Drop, wrong target,
stale publication and double publication leave all observable state unchanged.
Convenience methods wrap these APIs and now pass the registry to undo/redo.
`u64` revisions use checked addition; serialized revisions are lossless canonical
decimal strings.

`BranchState` / `DraftState` exported control-state version 1 at this slice (now version 2, see slice 2c) with explicit branch
identity and ordered history. The actor should mint unique `BranchId`s through
`with_id`; single-main `new` derives it from project ID. Private instance tokens
are separate: cloning/restoring changes publication target, and restored drafts
bind to their explicitly supplied owning restored branch. Strict acceptance
requires unchanged head, owner instance, persisted branch ID and snapshot hash,
then applies the draft's exact compiled effects as one undo step. The pure core
cannot authenticate a human caller; that remains the actor/UI gate.

Branch restore checks snapshots and revision count bounds, walks undo inverses,
validates every resulting snapshot, recompiles transaction intent and compares
exact Ops, then checks the ordered redo walk. Draft restore validates its stored
full base/hash/identity and replays all edit intents to reproduce the exact
working snapshot. Stale drafts can restore for review, never acceptance.
Unsupported state versions, malformed maps/media references, inconsistent
snapshots/stack order/effects/intent/base hashes return typed errors. Unknown
persisted fields are rejected. Structurally valid state is not evidence of
provider ownership or cryptographic store provenance.

`prepared_history.rs` adds example regressions and two independent properties
at 1000 cases each. The history property records complete projects *before*
serialization, then checks the restored undo/redo walk against that saved
snapshot path; it does not compute expected states by replaying saved Ops.
The second exercises draft command histories, restore, strict accept and one-step
undo against the saved base. Examples cover all preparation/drop paths,
effects/inverses, same-state retargeting, stale/double publication, restored
instance binding, nonempty redo, multi-edit drafts, new-edit redo clearing,
strict accept, revision boundaries and malformed history/maps/media. Regressions
also cover undo/redo rejection when the non-undoable `MediaRegistry` has deleted
or shortened the referenced media, with full observable-state equality on
rejected prepare/convenience calls. Two unit regressions additionally exercise
draft revision exhaustion/corrupt accept and canonical lossless revision
serialization.

Recovery-copy validation (WSL pure logic, ext4 target):

```text
CARGO_TARGET_DIR=/tmp/aerodirector-opencode-history-target cargo fmt --all --check
CARGO_TARGET_DIR=/tmp/aerodirector-opencode-history-target cargo clippy --workspace --all-targets --offline -- -D warnings
CARGO_TARGET_DIR=/tmp/aerodirector-opencode-history-target cargo test --workspace --offline
```

All three exited 0. **81 test functions passed**, zero failures/ignored/filtered:
14 unit, 23 command examples, 4 edit properties, 19 prepared-history tests,
3 source command examples, 7 source tests and 11 time properties. The 21
properties collect **21,000 generated cases** per run, plus 1000 deterministic
random edit histories and 52 explicit source-phase combinations. New
prepared-history regressions cover undo/redo rejection when the non-undoable
`MediaRegistry` has deleted or shortened referenced media, with full
observable-state equality on rejected prepare/convenience calls. No doc-test
suite is claimed (zero collected). Logs accompany the coordinator patch.
Coordinator must repeat gates on the actual worktree and obtain Gemini review.

This proves only pure preparation/publication and structural restore semantics.
Future store gates still require atomic SQLite head/Ops/inverses/receipt/outbox,
commit-before-publication, crash/reply-loss recovery, kills/power cuts/disk-full,
writer locks and authoritative Windows durability/latency evidence. No complete
SP-09 pass is claimed.

## Slice 2c — atomic draft batch (pure core)

Pure follow-up to slice 2b; no SQLite, actor, IO, receipts, dependencies or
`Cargo.lock` change. It supplies the history primitive that the future
`timeline_apply` tool needs; receipt integration and tool/design status updates
wait for the pending PRs that own those documents.

Contract implemented in `aero-core::history` (behavior in
[PROJECT_FORMAT](../PROJECT_FORMAT.md#atomic-draft-batch-timeline_apply-core)):

- `Draft::prepare_apply(expected_rev, Vec<Command>, &MediaRegistry)` and the
  `Draft::apply` wrapper: 1–50 Commands, one draft transaction/revision,
  progressive compilation, `expected_rev` against the draft head, checked
  arithmetic, `BatchError` with indexed typed failures, no live mutation on
  failure. Per-Command `NoChange` is preserved; there is no net-identity
  rejection.
- `Intent::EditBatch` (`edit_batch`), draft-only. `prepare_execute` still emits
  the legacy `Intent::Edit`. `prepare_accept` flattens `Edit` and `EditBatch` in
  order into one `AcceptDraft` main undo step.
- Restore validates batch count (1..=50), exact effects and progressive replay,
  and rejects `EditBatch` in Branch history.
- `HISTORY_STATE_VERSION = 2`; v1 Branch/Draft states normalize losslessly and
  restore (golden fixtures from the v1 code), exports are always v2, `EditBatch`
  in v1 and unsupported versions are rejected, `deny_unknown_fields` unchanged.
  Old readers may reject `edit_batch` with an untyped serde unknown-variant error
  before any version check; this slice does not make them return typed errors.

Tests (`tests/atomic_batch.rs`, 22 functions incl. one 1000-case property, plus
2 new unit tests in `history.rs`): batch sizes 0/1/2/50/51; middle/late atomic
failures with index; progressive dependence; stale `expected_rev`; revision
exhaustion and Command overflow; net-identity success; legacy singleton output
and singleton-batch effect equivalence; inverse; mixed Edit/EditBatch accept and
undo/redo with a golden accepted-branch fixture; restore round trip and
command/order/ops/count corruption; Branch rejection; v1 golden migration, v2
golden, v1-with-batch, newer-version and unknown-field rejection; publish
stale/wrong-target/already-published; registry validation at index and on
restore; property: a batch equals the sequential edits it replaces, round-trips
and accepts/undoes.

Still not proven: durable atomic commit of a batch, receipts/idempotency for
`timeline_apply`, actor serialization, and any Windows durability or latency
result. Design status stays unchanged until the integrating PRs merge.
