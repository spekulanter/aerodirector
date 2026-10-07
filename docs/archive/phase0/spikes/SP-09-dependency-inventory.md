# SP-09 dependency inventory (evidence record)

Status: **docs-only evidence record.** The route below is **RECOMMENDED, not adopted**:
no dependency was added to the workspace, `Cargo.toml` and `Cargo.lock` at the base
commit are untouched by this document, and nothing here was compiled or run on
Windows. **Native MSVC compilation remains UNVERIFIED.** This is not a license
review, not a durability result, and not permission to introduce an
`unsafe_code` exception, a guarded-write carve-out, or any SQLite runtime code.

- Anchors: base commit `f9aaf309657e14bb58dbae9c9c067b289cbd8ad6` (this branch's
  parent, clean worktree at inspection). Design proposal inspected at commit
  `cb8d61b5894cc030273d2c52a039fab3333d75c0`, file
  `docs/spikes/SP-09-durability-design.md`, blob
  `16702a98a56ee814320b0fdb56eb87fdca5bbcb3`
  ([permalink](https://github.com/spekulanter/aerodirector/blob/cb8d61b5894cc030273d2c52a039fab3333d75c0/docs/spikes/SP-09-durability-design.md),
  repo access required; the commit itself was verified locally with
  `git cat-file`/`git show` at inventory time).
  That design doc is **unmerged** (PR #11, head `polly/sp09-durability-design`,
  state OPEN at inventory time) and does **not** exist at the base commit; every
  `§` reference below points at the pinned `cb8d61b` blob above, not at a
  working-tree file.
- Evidence date: 2026-10-06. Resolution host: Linux, cargo 1.99.0
  (`5f94df478 2026-08-27`) / rustc 1.99.0 (`b940084d7 2026-09-28`), matching the
  pinned toolchain in `rust-toolchain.toml` (channel 1.99.0). The workspace root
  `Cargo.toml` sets `resolver = "3"`, edition 2024 and denies `unsafe_code`
  (workspace lints).

## 1. The recommended route (one line)

```toml
rusqlite = { version = "=0.40.2", default-features = false, features = ["bundled"] }

[target.'cfg(windows)'.dependencies]
windows-sys = { version = "=0.61.2", features = ["Win32_Foundation", "Win32_Storage_FileSystem", "Win32_System_IO"] }
```

`default-features = false` is **mandatory**: rusqlite 0.40.2 declares
`default = ["cache", "ffi-sqlite-wasm-rs"]` (verified in
`$CARGO_HOME/registry/src/index.crates.io-1949cf8c6b5b557f/rusqlite-0.40.2/Cargo.toml.orig:143`
and in the crates.io API for the same version), so defaults would add the
`cache`→`hashlink` chain and a wasm-only FFI dependency outside the design.

## 2. Exact scratch resolution (reproducible)

Scratch package outside the repository, `/tmp/opencode/sp09-resolve`, contents:

`Cargo.toml` (verbatim, reproducible manifest):

```toml
[package]
name = "sp09-resolve"
version = "0.0.0"
edition = "2021"
publish = false

[dependencies]
rusqlite = { version = "=0.40.2", default-features = false, features = ["bundled"] }

[target.'cfg(windows)'.dependencies]
windows-sys = { version = "=0.61.2", features = ["Win32_Foundation", "Win32_Storage_FileSystem", "Win32_System_IO"] }

[features]
cache-test = ["rusqlite/cache"]
```

`src/main.rs`: `fn main(){}`. The `cache-test` feature exists only to probe the
off-route `cache` chain; it was never activated by the commands below.

Commands (from inside `/tmp/opencode/sp09-resolve`):

```sh
cargo metadata --format-version 1 --filter-platform x86_64-pc-windows-msvc > meta.json 2>err.txt
cargo tree -e normal,build --target x86_64-pc-windows-msvc --offline
```

The first command implicitly wrote the scratch `Cargo.lock`; `err.txt` records
`Locking 16 packages to highest compatible versions` plus the downloads
(`rusqlite 0.40.2`, `libsqlite3-sys 0.38.2`, `fallible-iterator 0.3.0`,
`fallible-streaming-iterator 0.1.9`, `vcpkg 0.2.15`).

Counts, stated precisely to avoid confusion:

- Scratch `Cargo.lock`: lockfile format `version = 4`, **16 registry packages +
  1 local root** (17 `[[package]]` blocks).
- MSVC-filtered resolution graph (`meta.json` `resolve.nodes` under
  `--filter-platform x86_64-pc-windows-msvc`): **13 registry crates + the root**
  = 14 nodes. This is the "13-package MSVC-filtered route".
- The 3 lock-only crates (`hashlink 0.12.2` MIT OR Apache-2.0, `hashbrown
  0.17.1` MIT OR Apache-2.0, `foldhash 0.2.0` **Zlib** per crates.io — all
  permissive, none GPL/AGPL/non-commercial) are in the lock solely because the scratch manifest
  references `rusqlite/cache` from the unused `cache-test` feature. They are
  **not** in the on-route MSVC graph; `hashlink-0.12.2.crate` was never
  downloaded, so only its lock checksum (not an on-disk SHA256) is recorded.

`cargo tree -e normal,build --target x86_64-pc-windows-msvc` output (13 crates):

```text
sp09-resolve v0.0.0 (/tmp/opencode/sp09-resolve)
├── rusqlite v0.40.2
│   ├── bitflags v2.13.2
│   ├── fallible-iterator v0.3.0
│   ├── fallible-streaming-iterator v0.1.9
│   ├── libsqlite3-sys v0.38.2
│   │   [build-dependencies]
│   │   ├── cc v1.6.0
│   │   │   ├── find-msvc-tools v0.1.14
│   │   │   └── shlex v2.0.1
│   │   ├── pkg-config v0.3.34
│   │   └── vcpkg v0.2.15
│   └── smallvec v1.16.2
└── windows-sys v0.61.2
    └── windows-link v0.2.1
```

Active features at resolution (from `meta.json` `resolve.nodes`):
`rusqlite` = `["bundled", "modern_sqlite"]`; `libsqlite3-sys` =
`["bundled", "bundled_bindings", "cc", "default", "min_sqlite_version_3_34_1",
"pkg-config", "vcpkg"]`; `windows-sys` = the 3 requested features plus the
transitively enabled parents `Win32`, `Win32_Storage`, `Win32_System`, `default`.

## 3. Full inventory: 13 on-route packages

Sources: scratch `Cargo.lock` checksums, SHA256 of the downloaded `.crate`
files under `$CARGO_HOME/registry/cache/index.crates.io-1949cf8c6b5b557f/`
(recomputed at inventory time; **all 13 match the lock checksums exactly**),
crates.io API for the exact versions, and the checksum-verified unpacked
sources under `$CARGO_HOME/registry/src/index.crates.io-1949cf8c6b5b557f/`.
"Locked@base" = already present in the repository `Cargo.lock` at
`f9aaf309657e14bb58dbae9c9c067b289cbd8ad6` at that exact version.

| Crate | Exact version | License (verified) | Route features / role | Build vs runtime | Locked@base | `.crate` SHA256 (= lock checksum) |
|---|---|---|---|---|---|---|
| rusqlite | 0.40.2 | MIT (crates.io API; `LICENSE` in `.crate`: "Permission is hereby granted…") | `bundled` only; `default-features = false`; `modern_sqlite` auto-enabled by `bundled` | normal | **new** | `23f2a97da3e3873c73cb2a2e71b35c40ff95e0b1eefa8d72d8499a6928c3b5b3` |
| libsqlite3-sys | 0.38.2 | MIT (crates.io API; `LICENSE` in `.crate`) | `bundled`,`bundled_bindings`,`cc`,`default`,`min_sqlite_version_3_34_1`,`pkg-config`,`vcpkg`; `links = "sqlite3"` | normal + runs `cc` at build time | **new** | `f1d20bef17f513b9b3004532233187769cd072d790971f4e4da0e346eb6401e8` |
| bitflags | 2.13.2 | MIT OR Apache-2.0 (crates.io API; `LICENSE-MIT`/`LICENSE-APACHE` in `.crate`) | normal dep of rusqlite | runtime (normal) | yes, 2.13.2 (1.3.2 coexists for other users) | `3ded4057c258ba199e2d26386d3af3780957ecaee6c4ef4041c6b4b8b97c0b06` |
| smallvec | 1.16.2 | MIT OR Apache-2.0 (same evidence) | normal dep of rusqlite | runtime (normal) | yes | `f9395f0f0eee849a9b707b2f06bb92a6a422090e2123bb2ef8e87a0e61892a8e` |
| fallible-iterator | 0.3.0 | MIT OR Apache-2.0 (license string `MIT/Apache-2.0`; dual files) | normal dep of rusqlite | runtime (normal) | **new** | `2acce4a10f12dc2fb14a218589d4f1f62ef011b2d0cc4b3cb1bba8e94da14649` |
| fallible-streaming-iterator | 0.1.9 | MIT OR Apache-2.0 (same) | normal dep of rusqlite | runtime (normal) | **new** | `7360491ce676a36bf9bb3c56c1aa791658183a54d2744120f27285738d90465a` |
| cc | 1.6.0 | MIT OR Apache-2.0 (same) | build-dep of libsqlite3-sys (`bundled` → `cc`) | **build-time only** | yes | `f74872d07caf508b30a21f6836e7d7016a2eaf7d9ff4f48deaa58cd8a0407630` |
| find-msvc-tools | 0.1.14 | MIT OR Apache-2.0 (same) | normal dep of cc (MSVC tool discovery) | **build-time only** | yes | `aedcfb3409746eddb02b9e19ebda1c3394f759a152e48ee875a0844d1b955484` |
| shlex | 2.0.1 | MIT OR Apache-2.0 (same) | normal dep of cc | **build-time only** | yes | `f8fadd59c855ef2080decdef8ff161eb6661b86933c9d82e5ba29dc602a55aba` |
| pkg-config | 0.3.34 | MIT OR Apache-2.0 (same) | build-dep of libsqlite3-sys via inherited default feature (see §4) | **build-time only** | yes | `f6b464fbc74e149a392436b17d523f769e057cb6877f6a5c4618bc6f11800548` |
| vcpkg | 0.2.15 | MIT OR Apache-2.0 (`MIT/Apache-2.0`; dual files) | build-dep of libsqlite3-sys via inherited default feature (see §4) | **build-time only** | **new** | `accd4ea62f7bb7a82fe23066fb0957d48ef677f6eeb8215f372f52e48bb32426` |
| windows-sys | 0.61.2 | MIT OR Apache-2.0 (crates.io API; `license-mit` + `license-apache-2.0` files in `.crate`) | `Win32_Foundation`, `Win32_Storage_FileSystem`, `Win32_System_IO` (+ transitive parents); target-gated `cfg(windows)` | runtime (normal, Windows only) | yes, 0.61.2 (0.45.0 and 0.59.0 coexist for other users) | `ae137229bcbd6cdf0f7b80a31df61766145077ddf49416a728b02cb3921ff3fc` |
| windows-link | 0.2.1 | MIT OR Apache-2.0 (same dual files) | sole normal dep of windows-sys (the `link!` macro shim) | runtime (normal, Windows only) | yes | `f0805222e57f7521d6a62e36fa9163bc891acd422f971defe97d64e70d0a4fe5` |

Every `.crate` SHA256 in the table was recomputed at inventory time from
`$CARGO_HOME/registry/cache/index.crates.io-1949cf8c6b5b557f/` and compared
programmatically against the scratch `Cargo.lock` checksum: all 13 match
exactly (plus `hashbrown 0.17.1` and `foldhash 0.2.0` for the off-route chain;
`hashlink 0.12.2` was never downloaded, so only its lock checksum is recorded).

No crate in the 13-package graph is GPL, AGPL or non-commercial: all are MIT,
MIT OR Apache-2.0 (dual), or (for the bundled C sources) public domain. This
satisfies the AGENTS.md license gate **for the inventory only**; it is not a
legal review.

## 4. `vcpkg` / `pkg-config` correction to design §10

Design doc §10 (pinned blob above) lists "Excluded: … `vcpkg`/`pkg-config`
system linking." Correction verified from the sources:

- **Linking route is excluded**: `libsqlite3-sys` 0.38.2 `build.rs:97-113`
  dispatches to `build_bundled::main` when `feature = "bundled"` is on; the
  `try_pkg_config` / `try_vcpkg` probes (`build.rs:456-490, 511-514`) live in
  the `build_linked` path, which this route never takes. No system SQLite is
  probed, linked, or shipped; the amalgamation is compiled and statically
  linked, no `sqlite3.dll`.
- **But both crates are still compiled**: rusqlite's dependency on
  libsqlite3-sys uses `uses_default_features = true` (verified in the crates.io
  dependency API and in `meta.json`), libsqlite3-sys' `default = ["min_sqlite_version_3_34_1"]`
  and `min_sqlite_version_3_34_1 = ["pkg-config", "vcpkg"]`
  (`$CARGO_HOME/.../libsqlite3-sys-0.38.2/Cargo.toml.orig:30`). So `pkg-config`
  and `vcpkg` appear as **build-dependencies** in the MSVC graph (confirmed in
  the `cargo tree` output above) and belong in the third-party notice list.
  Both are MIT OR Apache-2.0.

## 5. Bundled SQLite native provenance (full SOURCE_ID, hashes, byte-comparison)

From the checksum-verified unpacked crate `$CARGO_HOME/registry/src/index.crates.io-1949cf8c6b5b557f/libsqlite3-sys-0.38.2/sqlite3/`:

- `SQLITE_VERSION` = `"3.53.2"` (`sqlite3.h`).
- Full `SQLITE_SOURCE_ID` =
  `"2026-06-03 19:12:13 d6e03d8c777cfa2d35e3b60d8ec3e0187f3e9f99d8e2ee9cac695fd6fcdf1a24"`
  (identical `#define` in both `sqlite3.c` and `sqlite3.h`).
  Check-in: [sqlite.org/src/info/d6e03d8c777cfa2d35e3b60d8ec3e0187f3e9f99d8e2ee9cac695fd6fcdf1a24](https://sqlite.org/src/info/d6e03d8c777cfa2d35e3b60d8ec3e0187f3e9f99d8e2ee9cac695fd6fcdf1a24)
  (HTTP 200 at inventory time).
- SHA256 of the vendored `sqlite3.c` (9,507,037 bytes):
  `0a409f1633283fa31a9126b11fbfd64a1991c5d30defad07e5745d4667f5e23d`.
- SHA256 of the vendored `sqlite3.h` (690,725 bytes):
  `9e69a1353a4288450b0d5239ede11fc7f1f4c8e5eb07491fc8317eacb5b7de7e`.
- **Tag comparison actually performed on 2026-10-06**: the two files were
  downloaded from the rusqlite git tag `v0.40.2` (verified to exist:
  `refs/tags/v0.40.2` → commit `e88f112bef7899234a497baed5cc3c3d553deeb8`) via
  [raw sqlite3.c](https://raw.githubusercontent.com/rusqlite/rusqlite/v0.40.2/libsqlite3-sys/sqlite3/sqlite3.c)
  and
  [raw sqlite3.h](https://raw.githubusercontent.com/rusqlite/rusqlite/v0.40.2/libsqlite3-sys/sqlite3/sqlite3.h);
  the downloaded files are **byte-identical** to the vendored ones (same sizes
  and both SHA256s equal, recorded in `/tmp/opencode/tag_sqlite3_v0402.c` and
  `/tmp/opencode/tag_sqlite3_v0402.h`). The byte-identical claim is therefore
  substantiated for both amalgamation files against that tag; it is not
  extended to any other upstream artifact.
- License: **public domain**. The vendored `sqlite3.c` header states the
  dedication; [sqlite.org/copyright.html](https://www.sqlite.org/copyright.html)
  states "All of the code and documentation in SQLite has been dedicated to the
  public domain by the authors… signed affidavits". No attribution duty; record
  provenance in the eventual third-party list per design §10.

## 6. `load_extension`: C compile flag vs disabled Rust API feature

Two different layers; do not conflate:

- **C side (on):** `libsqlite3-sys` 0.38.2 `build.rs` always passes
  `-DSQLITE_ENABLE_LOAD_EXTENSION=1` in the bundled compile (`build.rs:161`;
  also `-DSQLITE_DEFAULT_FOREIGN_KEYS=1` at `:153` and
  `-DSQLITE_THREADSAFE=1` at `:166`). So the bundled C library *contains* the
  extension-loading code.
- **Rust side (off):** rusqlite's `load_extension` feature
  (`rusqlite-0.40.2/Cargo.toml.orig:38`, defined as `load_extension = []`) is
  **not** enabled by this route, so rusqlite's Rust API surface for
  `load_extension` / `enable_load_extension` is not compiled into the safe
  wrapper. Design §10 excludes it.
- Open implication (deliberately **not** resolved here): the raw symbols remain
  in the statically linked C library and are reachable through `libsqlite3-sys`
  FFI; whether additional in-app enforcement (e.g. `SQLITE_DBCONFIG_DEFENSIVE`,
  exposed by rusqlite at `src/config.rs:38`) is required is a design decision
  reserved to the SP-09 PRs, not this inventory.

## 7. Windows lock / path-hardening API inventory (support only, not permission)

Verified in the checksum-verified unpacked crate
`$CARGO_HOME/registry/src/index.crates.io-1949cf8c6b5b557f/windows-sys-0.61.2/`.
In 0.61.x these are `windows_link::link!` extern declarations (unsafe fns,
static kernel32 imports), not hand-written wrappers.

| Symbol | File:line (windows-sys 0.61.2) | Feature |
|---|---|---|
| `LockFileEx` (`kernel32.dll`) | `src/Windows/Win32/Storage/FileSystem/mod.rs:259` | `Win32_Storage_FileSystem` |
| `LOCKFILE_FAIL_IMMEDIATELY` (=1) | same file `:2126` | `Win32_Storage_FileSystem` |
| `LOCKFILE_EXCLUSIVE_LOCK` (=2) | same file `:2125` | `Win32_Storage_FileSystem` |
| `HANDLE` (`*mut c_void`) | `src/Windows/Win32/Foundation/mod.rs:5119` | `Win32_Foundation` |
| `OVERLAPPED` | `src/Windows/Win32/System/IO/mod.rs:37` | `Win32_System_IO` |
| `GetDriveTypeW` | `Storage/FileSystem/mod.rs:171` | `Win32_Storage_FileSystem` |
| `GetFinalPathNameByHandleW` | `Storage/FileSystem/mod.rs:200` | `Win32_Storage_FileSystem` |
| `GetFileInformationByHandleEx` | `Storage/FileSystem/mod.rs:186` | `Win32_Storage_FileSystem` |
| `FILE_ATTRIBUTE_REPARSE_POINT` (=1024) | `Storage/FileSystem/mod.rs:1414` | `Win32_Storage_FileSystem` |

The three pinned features are therefore exactly sufficient for the design's
byte-0 lock plus the source-protection path checks. Microsoft's contract page:
[LockFileEx](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-lockfileex)
(HTTP 200). **This section is inventory/support only. It grants nothing: the
workspace still denies `unsafe_code`, and the §5 unsafe exception and the
guarded-write/output-capability carve-outs remain unresolved decisions of the
design doc — introducing them requires its own reviewed PR.**

Upstream artifact note: the windows-rs repository
([github.com/microsoft/windows-rs](https://github.com/microsoft/windows-rs)) has
**no tag for 0.61.2** — `git ls-remote --tags` at inventory time showed only
`0.61.0` (`5888c8c472ab9b35c3159c2912bb045dc3020a82`) in the `0.61.x` line, and
`raw.githubusercontent.com/.../windows-sys-0.61.2/LICENSE` and `.../0.61.2/LICENSE`
both returned HTTP 404. The crates.io artifact
([crates.io API record for windows-sys 0.61.2](https://crates.io/api/v1/crates/windows-sys/0.61.2),
`.crate` SHA256 `ae137229…` in §3) is the authoritative pinned source; the
license files `license-mit` / `license-apache-2.0` inside the verified `.crate`
stand in for the missing tag LICENSE link. No source comparison against any
git tag was performed for windows-sys, and none is claimed.

## 8. Rust std advisory locking on the pinned toolchain (re-check of design §5)

Design §5 marked `[U]` that whole-file `File::try_lock` behavior had not been
re-checked on 1.99. It was re-checked at source level:
[rust-lang/rust tag 1.99.0, `library/std/src/sys/fs/windows.rs`](https://github.com/rust-lang/rust/blob/1.99.0/library/std/src/sys/fs/windows.rs)
fetched via raw (tag exists; download succeeded):

- `pub fn lock` at `:450`, `pub fn lock_shared` at `:454`.
- `pub fn try_lock` at `:458` issues the range call with arguments `0,
  u32::MAX, u32::MAX` at `:464-466` (whole-range lock), mapping
  `ERROR_LOCK_VIOLATION` at `:473`.
- `pub fn try_lock_shared` at `:480`, same `0, u32::MAX, u32::MAX` at `:486-488`.

So on 1.99.0 std `try_lock` still locks the entire range, and the design's
conclusion — a byte-0 `LockFileEx` instead of std locking — remains the
intended choice at source level. **Runtime behavior on real Windows file
handles (including the offset-4096 metadata interplay) was not executed and
remains UNVERIFIED.**

## 9. MSRV vs the pinned toolchain (paper check only)

Declared `rust-version` per crate (crates.io API for the exact versions, backed
by the `.crate` manifests): windows-sys 0.61.2 → 1.71; windows-link 0.2.1 →
1.71; cc 1.6.0 → 1.65.0; find-msvc-tools 0.1.14 → 1.65.0; pkg-config 0.3.34 →
1.63; bitflags 2.13.2 → 1.56.0; shlex 2.0.1 → 1.46.0; rusqlite, libsqlite3-sys,
smallvec, fallible-iterator, fallible-streaming-iterator, vcpkg → none declared.
Highest declared MSRV on-route is 1.71 < pinned 1.99.0. **This is a metadata
comparison, not a compatibility proof: `cc` compiling the 9.5 MB amalgamation
with MSVC, the `windows-sys` link! shims under a Windows linker, and rusqlite's
undeclared-MSRV code were never built here. Native compilation remains
UNVERIFIED and is S1+ Windows work per AGENTS.md.**

## 10. What is still open (unchanged by this inventory)

Nothing here resolves any design decision. Explicitly still open, verbatim
anchors into the pinned `cb8d61b` blob:

- **G1** (batch `timeline_apply` pure preparation, one revision for N commands) — §2, `:54`.
- **G2** (receipt inputs / human-UI namespace ownership) — §2, `:55`.
- **G3** (no storage error code in the MCP enum) — §2, `:56`.
- **Unsafe exception and lock crate placement** — §5, `:111` (workspace
  `unsafe_code = "deny"` at base `Cargo.toml` lints).
- **Native byte-0 lock behavior on Windows** — §5 + §8 above; source re-check
  done, execution not done.
- **Guarded WAL mode choice, `journal_mode`/`synchronous=FULL`/checkpoint
  policy, `quick_check` vs full `integrity_check` on open** — §5/§11; SQLite
  core pragma capability ([pragma](https://www.sqlite.org/pragma.html),
  [WAL](https://www.sqlite.org/wal.html)) plus rusqlite readback via
  `Connection::pragma_update_and_check` exists — demonstrated only by
  rusqlite's own unit test at `rusqlite-0.40.2/src/pragma.rs:400-407`, which
  proves the API shape, not any durability outcome.
- **Power-cut / kill / disk-full validation and which VM or hardware counts as
  SP-09 evidence** — §8/§11 of the design doc; nothing was run.
- **OutputCapability carve-out for SQLite companion files** — §7, `:140`
  ([ADR 0006](../adr/0006-source-output-capabilities.md),
  [ADR 0036](../adr/0036-seven-crate-workspace.md)).
- Whether S1 may land without the lock — §11.

**No durability, crash-safety or power-loss success is claimed anywhere in this
document.**

## 11. Evidence log (all paths outside the repository)

- Scratch resolution: `/tmp/opencode/sp09-resolve/` — `Cargo.toml` (§2 verbatim),
  `Cargo.lock` (16 registry + root), `meta.json` (`cargo metadata --format-version
  1 --filter-platform x86_64-pc-windows-msvc` output), `err.txt` (lock + download
  log), `src/main.rs`.
- Tag byte-comparison artifacts: `/tmp/opencode/tag_sqlite3_v0402.c`,
  `/tmp/opencode/tag_sqlite3_v0402.h` (both hashes equal to vendored files, §5).
- Crate checksums: recomputed over `$CARGO_HOME/registry/cache/
  index.crates.io-1949cf8c6b5b557f/*.crate` (§3 table).
- Prior exploration session `e319b6db394c4f42a473416215ff9f57`
  ("explore-sp09-sqlite-licenses") whose scratch this document re-verified line
  by line at inventory time; independent re-runs are reproduced by §2.
- No credentials, tokens, personal paths beyond `$CARGO_HOME`/`/tmp` notation,
  or raw private logs are included.
