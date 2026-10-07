# SP-09 — Project-store / platform-boundary proposal

Status: **proposal only.** Docs-only; no code, tests, dependencies, Cargo or accepted-ADR
edits. Nothing here is accepted, implemented or proven. Base: `f9aaf30`.

## 1. Scope and what stays fixed

Accepted text that this proposal does **not** change:

| Fixed decision | Source |
|---|---|
| `.aerodir` folder, SQLite WAL/`synchronous=FULL`, dedicated actor thread, bounded channel 256 | `docs/adr/0005-sqlite-project-store.md` |
| Exclusive `LockFileEx` **byte-0** lock on `project.lock` is the session lock | `docs/PROJECT_FORMAT.md:146`, `docs/adr/0038-local-projects-and-sync.md` |
| JSON `{pid,instance_id,host,started}` at **offset 4096** is diagnostic, not authority | `docs/PROJECT_FORMAT.md:146` |
| No PID-based staleness inference; process death releases the lock | `docs/PROJECT_FORMAT.md:146`, ADR 0038 |
| Source identity `(volume serial, file ID)` + guarded writes; protect originals/sidecars even inside allowed roots | `docs/SECURITY.md:25-27`, `docs/adr/0006-source-output-capabilities.md`, `AGENTS.md:14-15` |
| WAL FULL, single writer, `wal_autocheckpoint=0` | `docs/PROJECT_FORMAT.md:144` |
| Native/Win32 code lives in `aero-platform`; `aero-core`/`aero-dji` stay pure | `docs/adr/0036-seven-crate-workspace.md:11`; `Cargo.toml:15` (`unsafe_code = "deny"`), `docs/spikes/SP-09-core-model.md:12-13` |

## 2. The actual gap: SQLite companion files vs. the guarded write path

**Known (from accepted text):**

- Every write must go through the guarded path: handle-relative create-new, reparse
  rejection, "on the newly opened file handle verify it is not a protected source identity and
  has one link", writes use that capability handle (`docs/SECURITY.md:27`). String-only
  canonicalization/filesystem guards are explicitly rejected because they cannot stop
  hardlink/reparse races (`docs/adr/0006-source-output-capabilities.md:15`).
- The store layout includes `project.db-wal` / `project.db-shm` "transient SQLite companions"
  (`docs/PROJECT_FORMAT.md:13`). WAL mode, checkpoints and TRUNCATE-on-close
  (`docs/PROJECT_FORMAT.md:144`) mean SQLite creates, extends, truncates and deletes those files.
- `docs/spikes/SP-09-core-model.md:176-178` and `:372-377` state the store, lock behavior and
  durability are not yet implemented or proven.

**The gap (inference from the above; not yet verified against SQLite source/runtime):**
a stock SQLite build opens `project.db`, `-wal`, `-shm` (and rollback/temp journals) **by path**
through its default Windows VFS. That open is neither handle-relative, nor create-new, nor
reparse-rejecting, nor identity-checked. No accepted text says how the store's own file I/O
satisfies the "all writes go through the guarded path" hard rule, so as written the store is
an unguarded writer next to user data. Likewise no accepted text says what protects the
companion names from being pre-planted as a hardlink/reparse to a source file by the same
user before first open or between sessions.

**Unverified claims (must be checked, not assumed):**

1. Exactly which files the pinned SQLite/driver creates by path on Windows (db, `-wal`,
   `-shm`, `-journal`, temp/super-journal) and with which flags.
2. Whether the default VFS can be given pre-opened handles or directory-relative opens
   (believed not without a custom VFS; unverified).
3. Whether `-shm` memory-mapping and WAL recovery behave correctly over a custom/handle-based
   VFS on NTFS.
4. Rust `std::fs::File::lock`/range-lock semantics for byte ranges: **unverified** here; no
   primary source is cited in this PR. Treat std's lock API as unproven for "byte 0 only,
   offset 4096 readable" until a primary source (std docs/source for the pinned toolchain) is
   cited. The accepted design names `LockFileEx` directly, which does not depend on std.
5. PR #18 inventory at exact head `8e0273e` may be cited as **unmerged evidence** of an
   inventory only; it is not proof of native runtime behaviour and is not relied on here.

## 3. Security requirement (non-negotiable in this proposal)

- A weaker **post-open** check (e.g. open by path, then verify identity/link count, or
  detect-after-write) is **not** equivalent to preventing writes to originals. By the time it
  runs the write path has already been opened or written, and same-user races (swap, hardlink
  creation, reparse retargeting) can occur between check and use.
- Folder ownership or ACLs do **not** dismiss same-user race/hardlink/reparse attacks: the
  attacker, a compromised decoder or a malicious sibling process runs as the same user.
- Therefore this proposal does not recommend accepting any detect-after-write or
  post-open-only scheme as meeting the guarded-write rule. Any actual guard exception or
  weakening of the ADR 0005/0006 contract needs an **explicit owner decision**, recorded as
  an ADR change; there is no silent waiver.

## 4. Options

| | A. Guarded / handle-relative VFS (or equivalently verified prevention) | B. Isolated temp-owned synthetic prototype |
|---|---|---|
| Idea | Custom SQLite VFS in `aero-platform` opening db/-wal/-shm/journals relative to a verified project-directory handle, create-new / reparse-rejecting, protected-identity + link-count checks on the **opened handle before any write**; or another route that is shown to prevent (not detect) writes to originals | Prototype store + lock + VFS experiments in a temp directory the test creates and owns; synthetic data only |
| Source access | Real project/source folders in production | **None.** No user-project entrypoint, no path accepts a user project, no source access |
| Can certify production store? | Only after evidence below | **No.** Cannot certify the production store or the source-protection claim |
| Closes the gap? | Is the candidate design; **not claimed solved** | No; it only de-risks mechanics (lock, VFS shm/WAL behaviour, crash) |
| Cost/risk | Large unsafe/FFI surface; SQLite VFS correctness (shm, locking, sector size, flush semantics) | Small; risk is mistaking it for evidence of safety |
| Status | **Proposed design; needs ADR + review** | **Proposed, safe to start** |

Recommendation (proposal): do B now to retire mechanical unknowns, and design A as the
production route. B must not be wired to any project-open path.

**Full operational real-project path remains blocked until source-protection proof.** The
store may not open a real user project (and nothing may be described as certified) before A,
or an equally verified prevention route, has passed the tests in §6 on Windows.

## 5. Routine engineering vs. owner decisions

Correcting the earlier report: these are **not** owner gates merely because Cargo changes.
They are routine engineering inside the accepted architecture, subject to safety-review,
lint and license gates:

- Adding permissive, vetted dependencies: license gate per `AGENTS.md:39-40` (no GPL/AGPL/non-commercial default-build dependencies; check and record the license before adding), `docs/PLAN.md:37`, `docs/adr/0026-lgpl-default.md`. ADR 0043 covers project licence/build profiles only, not dependency policy.
- Implementing the already-planned `aero-platform` crate (ADR 0036).
- Scoped native `unsafe` in `aero-platform`: scope the lint relaxation to that crate/module
  with `// SAFETY:` justification and review; **no blanket unsafe exemption** and
  `aero-core`/`aero-dji` stay `forbid`/`deny`.

These **do** need an explicit recorded decision (never silent): any exception to the
guarded-write rule, any weakening of the ADR 0005/0006/0038 contract, and any acceptance of
post-open/detect-after-write as sufficient.

Proposed-only (beyond accepted text), to be confirmed later: removable-volume, network
and cloud-folder policy beyond ADR 0038's "refuse network/redirected volumes" and sync
warning. **Not settled here:** `quick_check`/integrity-check cadence and real power-loss
evidence method (VM vs. hardware) — both remain open decisions.

## 6. Narrow native lock-only acceptance packet (no product code now)

Scope: the `ProjectLock` lifecycle only; no store, VFS or product code is requested by this
document. Scope any lint relaxation to the wrapper, not blanket.

| # | Test contract | Expectation |
|---|---|---|
| L1 | Two processes compete for `project.lock` | Exactly one holds the byte-0 exclusive lock; the other gets a typed "already open" result |
| L2 | Reader reads offset 4096 while locked | Succeeds; content is diagnostic and never consulted for authority |
| L3 | Holder killed (crash) | Lock released by OS; next opener acquires; no PID check used |
| L4 | Stale PID/metadata present with unheld lock | Opener acquires; metadata ignored, rewritten |
| L5 | Child process spawn | Lock handle is not inherited (`bInheritHandle=FALSE`/non-inheritable) |
| L6 | `project.lock` is a reparse point / junction target | Refused (open by handle, reparse rejected) |
| L7 | `project.lock` (or companion name) is a hardlink to a protected source identity | Refused **before any write**; source bytes and mtime unchanged |
| L8 | Native evidence | Run on real Windows NTFS; logs record OS build, command and file set; no claim from WSL/CI emulation |

Companion-file cases (`-wal`/`-shm` pre-planted as hardlink/reparse) are gated on option A and
are listed for later in the same table style; they are not part of the lock-only packet.

## 7. Open items / non-goals

- No duplicate G2/G3 taxonomy or SQLite-license inventory here.
- No claim that A solves the gap; it is a design proposal requiring review and Windows evidence.
- Real power-loss and integrity-check decisions are unresolved (§5).
- Independent other-vendor review of this document follows; earlier PRs are frozen.
