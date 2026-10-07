# SP-09 durability design (proposal)

**Status: proposal for review, docs only.** Nothing here is implemented, measured or passed, and no accepted ADR changes. The design is written against `main` `f9aaf30`. Receipt APIs come from PR #9 (`0d7f0c8`), which is not yet merged.

Labels used below:

- **[A]** an accepted requirement, with its source;
- **[P]** this proposal;
- **[S]** a suggestion from a proposal source, without authority;
- **[U]** unresolved or unverified.

## 1. Accepted constraints

- **[A] Store.** SQLite runs with `journal_mode=WAL`, `synchronous=FULL` and `wal_autocheckpoint=0`.
  - A PASSIVE checkpoint runs when the actor is idle ≥2 s or the WAL exceeds 64 MiB; a TRUNCATE checkpoint runs on close.
  - A dedicated actor OS thread owns the connection. It is fed by a bounded 256-message channel, a full channel returns `BUSY`, and it is never a Tokio task.
  - The project lock is a `LockFileEx` lock on byte 0.
  - Sources: [ADR 0005](../adr/0005-sqlite-project-store.md), [PROJECT_FORMAT](../PROJECT_FORMAT.md#autosave-and-crash-recovery), [ARCHITECTURE](../ARCHITECTURE.md).
- **[A] FULL is mandatory.** NORMAL needs a new ADR and a weaker promise shown in the UI. Latency never justifies weakening durability ([ROADMAP SP-09](../ROADMAP.md#phase-0--prove-the-boundaries)).
- **[A] One atomic transaction.** A single SQLite transaction commits the effects and inverses, the next head and stacks, the receipt, and the outbox rows. Publication and acknowledgment happen only after commit. A failed commit drops the preparation. Sources: [prepared history](../PROJECT_FORMAT.md#pure-prepared-history-prototype-sp-09-slice-2b), [ADR 0031](../adr/0031-mutation-receipts.md).
- **[A] Order of checks.** Authorization, including revocation, comes before receipt lookup. A matching replay is returned before revision and precondition checks. A different digest returns `REQUEST_ID_REUSED`.
- **[A] State domains and boundaries.**
  - Registry and Derived state never advance the head; receipts are control state ([ADR 0032](../adr/0032-state-domains-and-undo.md)).
  - Network and redirected volumes are refused ([ADR 0038](../adr/0038-local-projects-and-sync.md)).
  - Logs keep digests, not paths ([SECURITY](../SECURITY.md)).
  - Errors use the closed enum in [MCP_DESIGN §9](../MCP_DESIGN.md#9-error-model).
- **[A] Gates.**
  - 1000 kills injected at the commit, publish and outbox points.
  - A VM power cut under FULL.
  - One writer.
  - Disk-full produces no false success.
  - Commit latency on a local SSD: p95 ≤20 ms and p99 ≤100 ms, with checkpoint tails recorded.
- **[S] Superseded latency target.** S8 in [ARCHITECTURE_PROPOSAL](../proposal/ARCHITECTURE_PROPOSAL.md) asks for "p95 ≤5 ms". The ROADMAP gate above supersedes it.

## 2. Verified pure APIs and gaps

**On `main` (`aero-core/src/history.rs`):**

- `Branch::prepare_{execute,undo,redo,accept}` and `Draft::prepare_execute` return opaque `PreparedBranch` and `PreparedDraft` values.
- The prepared values expose `next_state()`, `effects()`, `inverse()`, `kind()` and `expected_hash()`.
- `publish(&mut p)` installs a preparation once. It fails with `AlreadyPublished`, `WrongTarget` or `Stale`.
- `Branch::restore` and `Draft::restore` re-verify the history and return a typed `RestoreError`.
- `HISTORY_STATE_VERSION = 1`.

**From the PR #9 diff (`aero-core/src/receipts.rs`):**

- `Request::task_start` and `Request::timeline_apply` (1–50 Commands).
- `Receipt::new` creates a receipt. `Receipt: TryFrom<RecordWire>` is the restore path, and it validates the version, digest and effect.
- `lookup_after_authorization(&Request, Option<&Receipt>)` returns `Execute`, `Replay(&SavedEffect)` or `ReceiptError::{WrongNamespace, WrongRequestId, RequestIdReused}`.
- Namespaces are `Bootstrap{project,grant}` and `Task{project,grant,task}`.

**Gaps [U]:**

- **G1, blocks batch `timeline_apply`.** A `DraftEdited` receipt requires `rev == expected_rev + 1`, but `Draft::prepare_execute` adds one revision per Command. A pure batch preparation is needed: N Commands produce one revision.
- **G2, blocks UI operations and `draft_create`.** PR #9 has no receipt inputs for these and no human/UI namespace. The [UI uses the same receipt path](../PROJECT_FORMAT.md#mutation-receipts-and-durable-jobs). This needs an owner or ADR decision.
- **G3, no storage error code.** The MCP enum has no storage-failure code. [P] Map storage failures to `INTERNAL`, `retryable:true`, plus a `log_ref`. The UI shows **Not saved**.

## 3. Commit protocol [P]

The actor processes one message at a time:

1. **Authorize.** The actor accepts only an `Authorized<Request>` minted by the authorization module. Slice 1 has only a test constructor, so no production path runs unauthenticated.
2. **Look up the receipt.** Read the row by `(namespace_key, request_id)` and restore it with `Receipt::try_from`; the row is untrusted.
   - A restore failure is `StoreCorrupt`, never treated as absent.
   - Then call `lookup_after_authorization`. `Replay` returns the saved effect; `RequestIdReused` returns that error.
3. **Check preconditions.** Compare `expected_rev`, task state and similar. A failure writes nothing and records no receipt.
4. **Prepare.** Run the pure preparation against the actor-owned Branch or Draft and Registry. The Registry is unchanged until publish.
5. **Commit.** In one `BEGIN IMMEDIATE` transaction:
   - append the `txn_log` row;
   - upsert the `next_state()` JSON;
   - insert the receipt;
   - insert the outbox rows;
   - then `COMMIT`.
6. **Handle failure.** Any failure before COMMIT returns OK leads to `ROLLBACK`, drops the preparation, publishes nothing and returns a typed error:
   - `DiskFull` for `SQLITE_FULL`;
   - `Io` for `SQLITE_IOERR*`;
   - `Internal` for `BUSY`/`LOCKED`, which a single writer makes impossible.

   An I/O error *during* COMMIT has an unknown outcome. The actor becomes **Faulted**: it refuses all work, the UI shows *Not saved — reopen*, and reopen reloads from disk. Clients resolve the outcome through receipts, never by revision inference.
7. **Publish.** Call `publish(&mut prepared)`. An `Err` here is an ordering fault after commit: the actor becomes Faulted, never acknowledges, and never reuses the preparation.
8. **Acknowledge.** Swap the ArcSwap snapshot, broadcast the patch, reply, then wake the outbox dispatcher. A failed reply is ignored; the client recovers through `request_get_receipt`.

Defense in depth: `UNIQUE(namespace_key, request_id)` and `UNIQUE(target, rev)`. A violation is `Internal` and the transaction rolls back.

## 4. Actor lifecycle [P unless marked]

- **Channel.** Use `std::sync::mpsc::sync_channel(256)` with `try_send`, so a full queue returns `BUSY` [A]. Each request carries a one-shot reply sender with capacity 1.
- **Open.** Each step fails closed:
  1. Refuse unsupported volumes and take the lock [A].
  2. Open read-write *without* create; new projects use a separate create-new path.
  3. Set the pragmas and **read them back**: `journal_mode` must be `wal` and `synchronous` must be `2`. The per-connection pragmas are re-applied on every open.
  4. Check `application_id` and `user_version`.
  5. Run `quick_check`.
  6. Load the state and `restore` it.
  7. Confirm that the `txn_log` maximum revision equals each head.
  8. Reconcile the outbox. Pending jobs are re-dispatched; running jobs are reconciled before retry [A].
  9. Start the loop.
- **Checkpoints.** `recv_timeout(2 s)` drives the idle PASSIVE checkpoint. After each commit, check the WAL size against 64 MiB. A checkpoint failure is logged and retried, never reported as a commit failure.
- **Close.**
  1. Reject new messages with `PROJECT_CLOSED`.
  2. Answer queued, uncommitted messages with that same typed error.
  3. Run the TRUNCATE checkpoint.
  4. Drop the connection.
  5. Release the lock **last**.
- **Panics.** No `catch_unwind` continuation. A panic or Faulted state closes the channel. Recovery is a fresh actor reopened from disk.

## 5. Lock and recovery

- **Lock** [A]: an exclusive lock on byte 0. JSON at offset 4096 is diagnostic only. There is no PID staleness inference, and a second opener is routed to the existing window.
- **[P] Use `windows-sys`, not std `File::try_lock`.** Rust 1.90.0's Windows `try_lock` locks the range `(0, u32::MAX:u32::MAX)` ([source](https://github.com/rust-lang/rust/blob/1.90.0/library/std/src/sys/fs/windows.rs)). Windows byte-range locks are mandatory, so a whole-range lock would make the offset-4096 metadata unreadable. Use `LockFileEx(…, 0, 1, 0, …)` instead. [U] This was not re-checked on toolchain 1.99.
- **[U] Unsafe exception.** The workspace denies `unsafe_code`. The lock needs one reviewed `#[allow(unsafe_code)]` function, and its crate placement is open: `aero-platform` per [ADR 0036](../adr/0036-seven-crate-workspace.md), or desktop.
- **Recovery** [A/P]:
  - SQLite replays the WAL.
  - `quick_check` runs on every open; the full `integrity_check` runs before backup or migration.
  - `StoreCorrupt` opens the project read-only and offers backups.
  - Nothing is silently discarded.

## 6. Minimal schema v1 [P]

The store schema version is independent of snapshot v2, history v1 and receipt v1.

| Table | Columns | Purpose |
|---|---|---|
| (pragmas) | `application_id` constant; `user_version` = store schema | Typed `NotAProjectStore`, `UnsupportedStoreVersion{found,supported}`; newer refused [A] |
| `branch_state` | `branch_id PK, state_json` | `BranchState` for restore |
| `draft_state` | `draft_id PK, task_id, state_json` | `timeline_apply` target |
| `txn_log` | `target, rev, kind, body_json`, `UNIQUE(target,rev)` | Ops/inverses/intent; recovery cross-check |
| `receipts` | `namespace_key, request_id, record_json, created_at`, `UNIQUE(namespace_key,request_id)` | ADR 0031 |
| `tasks` | `task_id PK, grant_id, task_type, created_at` | Atomic `task_start` |
| `outbox` | `job_id PK, kind, state, payload_json, created_at` | Required jobs |
| `registry_state` | `version, state_json` | `restore` needs a `MediaRegistry` |

- **Deferred.** Budgets, consent, ledger, extra branches and retention sweeps arrive through later migrations, following [PROJECT_FORMAT](../PROJECT_FORMAT.md#versions-and-migrations).
- **Main latency risk.** Writing the whole `state_json` on every commit is the simplest proof, but undo stacks grow and so does each write. If p95 or p99 fails, persist deltas with periodic snapshots, which is PROJECT_FORMAT's planned shape. Never switch to NORMAL.

## 7. Source protection and privacy [P, fail-closed]

- **Files.** The store touches only the fixed names `project.db`, `-wal`, `-shm` and `project.lock` inside the opened project folder.
- **Link checks.** Refuse a `project.db` with a link count above 1 or a reparse point.
- **[U] OutputCapability.** SQLite's companion files bypass `OutputCapability` ([ADR 0006](../adr/0006-source-output-capabilities.md)). This needs an explicit carve-out, and SP-10 still tests the source-in-project and link cases.
- **Row contents.** Rows hold IDs, digests and typed Commands. They never hold bearer grants, credentials or source paths, except Registry locators [A].
- **Error and log contents.** Errors and logs carry codes and a `log_ref`. They never carry SQL values, paths, titles or GPS.
- **Extensions.** The bundled build defines `SQLITE_ENABLE_LOAD_EXTENSION`. Never enable rusqlite `load_extension`. Set `SQLITE_DBCONFIG_DEFENSIVE` and `trusted_schema=OFF`.
- **Lock metadata.** The `host` and `pid` in the lock diagnostics are excluded from sync-safe packages and diagnostics.

## 8. Validation plan (Windows authoritative; nothing run)

- **Process kills.** A harness child is built with an off-by-default fault-point feature. Kill points:
  - before COMMIT;
  - after COMMIT, before publish;
  - after publish, before reply;
  - after reply, before dispatch;
  - random `TerminateProcess` kills.

  The parent records flushed acknowledgments. After every reopen it requires:
  - every acknowledged receipt and effect is present;
  - a retry returns `Replay`;
  - no duplicate jobs;
  - `quick_check` is OK;
  - head equals the `txn_log` maximum;
  - the snapshot hash matches.

  Run 1000 iterations. **Process kills keep the OS cache, so they never test flushes or certify power loss.**
- **Power cut.** Use Hyper-V `Stop-VM -TurnOff` with the store on the guest VHDX and the host caching configuration recorded. This is evidence for that configuration only. Physical power loss stays unverified until it is tested.
- **Disk full.** Use a small VHDX. Expect typed `DiskFull`, no publish or ack, and a clean reopen.
- **Latency.** Release build, 500 items, realistic undo depth, local NVMe, ≥200 warm commits. Report p95, p99 and checkpoint tails. A miss is a failure to fix, not a reason to relax the gate.
- **WSL unit tests.** A fault-injecting wrapper proves ordering, rollback and the Faulted state, not durability.

## 9. Recommended PR split [P]

1. **P0, pure `aero-core`.** Batch draft preparation (G1). Receipt inputs for `draft_create` and UI operations once G2 is decided.
2. **S1, store core: the smallest coherent slice.**
   - Schema v1 and the actor.
   - The §3 protocol for `task_start` and `timeline_apply`. Until P0 lands, `timeline_apply` accepts one Command only and `len>1` gets a typed rejection.
   - Outbox rows, using one test-only job kind.
   - Pragma readback, the checkpoint policy, restore on reopen, the Faulted state and typed errors.
   - WSL tests and a Windows reopen smoke test.
   - No lock, so S1 makes no claim of cross-process single-writer protection.
3. **S2, lifecycle.** `LockFileEx`, lock metadata, second-opener routing, volume refusal, backups on open and every 30 minutes, and close ordering.
4. **S3, evidence.** The Windows kill, disk-full and latency harness. VM power-cut evidence is recorded separately.
5. **S4, branch receipts and dispatcher.** Branch edit, undo, redo and accept receipts (after G2), and the dispatcher with real V0 jobs.

## 10. Dependencies and licensing [P; nothing installed or downloaded]

Sources are the crates.io API and tagged sources, read on 2026-10-06.

Proposed pins:

- `rusqlite = { version = "=0.40.2", default-features = false, features = ["bundled"] }`. The default `cache` feature (hashlink) is added only if `prepare_cached` is used.
- `windows-sys` `0.61.2`, already in `Cargo.lock`.

| Item | Version / features | License | Evidence | Notes |
|---|---|---|---|---|
| rusqlite | 0.40.2; `bundled` | MIT | [crates.io](https://crates.io/crates/rusqlite/0.40.2), [LICENSE](https://github.com/rusqlite/rusqlite/blob/v0.40.2/LICENSE) | Requires bitflags ^2.6, fallible-iterator ^0.3, fallible-streaming-iterator ^0.1, smallvec ^1.6.1, libsqlite3-sys ^0.38.2 |
| libsqlite3-sys | 0.38.2; `bundled` → `cc`, `bundled_bindings` | MIT; `links="sqlite3"` | [Cargo.toml](https://github.com/rusqlite/rusqlite/blob/v0.40.2/libsqlite3-sys/Cargo.toml) | Statically compiles vendored `sqlite3.c`; no DLL shipped |
| SQLite (C) | 3.53.2 (`2026-06-03 … d6e03d8c`) | Public domain | [sqlite3.h](https://github.com/rusqlite/rusqlite/blob/v0.40.2/libsqlite3-sys/sqlite3/sqlite3.h), [copyright](https://www.sqlite.org/copyright.html) | No attribution duty; record provenance in third-party list. Flags include `THREADSAFE=1`, `LOAD_EXTENSION=1` (§7) |
| bitflags, smallvec, fallible-iterator, fallible-streaming-iterator | 2.x, 1.x, 0.3, 0.1 | MIT OR Apache-2.0 | crates.io | Exact resolved versions [U] until S1 `cargo tree` |
| cc (build only) | ^1.2.27 | MIT OR Apache-2.0 | crates.io | MSVC toolchain on Windows |
| hashlink → hashbrown (only with `cache`) | 0.12.2 → 0.17 | MIT OR Apache-2.0 | crates.io | Off in this proposal |
| windows-sys | 0.61.2; `Win32_Foundation`, `Win32_Storage_FileSystem`, `Win32_System_IO` | MIT OR Apache-2.0 | [crates.io](https://crates.io/crates/windows-sys/0.61.2), [windows-rs](https://github.com/microsoft/windows-rs) | Sole dependency windows-link 0.2.1 (MIT OR Apache-2.0) |

Excluded: `bundled-sqlcipher*` (OpenSSL), `buildtime_bindgen`, `load_extension`, and `vcpkg`/`pkg-config` system linking. [U] Before S1 merges, it still needs `cargo tree -e normal,build`, a license scan and the AGENTS.md GPL/AGPL/non-commercial check.

## 11. Unresolved decisions

- G1–G3 (§2).
- The unsafe exception and the lock's crate placement (§5).
- The OutputCapability carve-out for SQLite companion files (§7).
- `quick_check` or full `integrity_check` on every open.
- Whether S1 may land without the lock.
- Which VM or hardware configuration counts as SP-09 power-cut evidence.
