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
  - Source time is `SrcTime { ticks, time_base: Rational32 }`. Comparison uses i128
    cross-products. Ticks serialize as canonical decimal strings.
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
    boundary, split outside the clip, range inside the clip, `SourceTimeNotRepresentable`,
    overflow, `NoChange`, or a wrapped `ValidationError`.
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
cargo test --workspace                               → 41 passed, 0 failed
```

The 41 test functions break down as follows:

- 11 unit tests in `src/` (time and IDs).
- 19 example tests in `tests/commands.rs`.
- 4 property tests in `tests/edit_props.rs`.
- 7 property tests in `tests/time_props.rs`.

Each of the **11 property tests runs 1000 generated cases**, which makes 11,000 generated cases per
run. `random_generator_exercises_every_command` adds 1000 more seeded random edit sequences. It
fails if any Command kind commits fewer than 200 times. The tally at the time of writing, as
committed/attempted:

| Command | Committed / attempted |
|---|---|
| add | 6248 / 6788 |
| move | 740 / 1909 |
| trim | 1996 / 2812 |
| split | 1474 / 1916 |
| ripple_delete | 404 / 1102 |
| reorder | 606 / 1468 |
| remove | 918 / 918 |
| undo | 5961 / 7719 |
| redo | 3422 / 6458 |

Properties (random histories over all 13 frame rates and a synthetic registry):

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

A sanity mutation check was done by hand. Removing the head check in strict accept, or dropping
the source shift in split, makes the property tests fail. Dropping the V1 trim ripple makes the
example test fail. The property tests allow it, because the broken trims are only rejected.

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
- **Known limitation.** A trim, split or ripple-delete that would move `src_in` by a time that is
  not a whole number of ticks is rejected with `SourceTimeNotRepresentable`. One example is a
  29.97 fps frame against a 1/1000 time base. This keeps source time exact and unrounded, but the
  UX for such media needs a decision before V0.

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
