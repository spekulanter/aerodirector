# SP-02 — BtbN pinned archive: measured inspection report

Status: **measured archive hash/content inspection only (documentation).**
Shipping remains **NO-GO**. No artifact is adopted, no binary was executed,
built, linked or benchmarked, and no source, manifest, dependency or ADR was
changed. Archive presence, filename (`lgpl`), `LICENSE.txt` or source
availability do not certify an artifact. This report does not make a legal
determination and does not reopen [ADR 0010](../adr/0010-ffmpeg-artifact.md),
[ADR 0026](../adr/0026-lgpl-default.md) or
[ADR 0043](../adr/0043-open-source-license.md).

- Inspection by: Sonnet 5.5 (`claude-sonnet-5-5`). The archive was downloaded
  once, 2026-10-06T21:07Z; publisher metadata rechecked 2026-10-06T21:09:37Z.
- Evidence cache (outside the repository, not committed):
  `aerodirector-artifact-qualification/sp02-btbn-20261005` (local owned cache).
- Companion ledger: [SP-02-btbn-archive-sha256-ledger.txt](SP-02-btbn-archive-sha256-ledger.txt)
  (verbatim copy of the cache's `per_file_sha256.txt`).

## 1. Part A — measured (archive hash and content inspection)

### 1.1 Candidate and hash chain

| Item | Value |
|:--|:--|
| Release | `autobuild-2026-10-05-13-07` (BtbN/FFmpeg-Builds; not draft, not prerelease; published 2026-10-05T13:08:43Z) |
| Asset | `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` |
| URL | `https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-10-05-13-07/ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` |
| Size | 77229628 bytes (matches API) |
| Asset updated | 2026-10-05T13:08:03Z; not expired at recheck (HTTP 200) |
| Archive SHA-256 (computed) | `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` |
| Release API digest | identical |
| `checksums.sha256` entry | identical |
| `checksums.sha256` SHA-256 (computed, 5728 B) | `72f2300b3cf2cbd6747e2f7027db293d9b7953e4bb27417bc2c688cfe3dfb0c1` (equals API digest) |
| Ledger SHA-256 | `d3514d391e187ad3ab1e2256c2f6c853b0328a2ffc73c600e4e21b3ad97fcc16` (224 files) |
| Zip listing (`zip_listing.tsv`, cache) SHA-256 | `a3ff5468114218ecc802ed65f62a6b15237957307c5a632f214503222f560e37` |

The three hash sources agree. Agreement shows the download matches what the
publisher published; it says nothing about what the content was built from.

### 1.2 Content inventory (one top-level directory, no unsafe names)

Entries were listed before extraction; all share the single root
`ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0/`. Extraction went only
into the owned cache. Per-file SHA-256 and size are in the ledger.

| Group | Count | Notes |
|:--|--:|:--|
| `LICENSE.txt` | 1 | LGPL v3 text (SHA-256 `da7eabb7…0b4464768`, 7651 B) |
| `bin/` | 10 | `ffmpeg.exe`, `ffprobe.exe`, `ffplay.exe`, `avcodec-63`, `avdevice-63`, `avfilter-12`, `avformat-63`, `avutil-61`, `swresample-7`, `swscale-10` DLLs |
| `lib/` | 28 | per library: `.def`, MinGW `libX.dll.a`, and `X.lib` (+ `pkgconfig/*.pc`) |
| `include/` | 145 | headers for the 7 libraries |
| `doc/`, `presets/` | 35, 5 | not relevant to linking |

- Header version: `FFMPEG_VERSION "n9.0.2-22-g46d8f462ee-20261005"`;
  `.pc` version `libavcodec 63.1.102`; libavutil 61.1.102. DLL names match
  the library majors in the official 9.0.2 library set.
- Only one DLL set is present; no mixed builds inside the archive.
- `ffplay.exe` is included (19133440 B) although the product needs only
  `ffmpeg.exe`/`ffprobe.exe`; a future manifest must decide whether to keep it.

### 1.3 Declared build information (publisher-declared; recorded during inspection, not re-derived by execution)

- Recorded in the cache `notes/configure_string.txt`. It contains
  `--enable-version3`, `--enable-shared --disable-static`,
  `--target-os=mingw32`, `--cross-prefix=x86_64-w64-mingw32-` and
  `--extra-version=20261005`. It contains **no** `--enable-gpl` and **no**
  `--enable-nonfree`; `--disable-libx264 --disable-libx265` are present.
- It enables many external libraries, including libvpl, vulkan, libdav1d,
  librav1e, libaom, libsvtav1, libvvenc, libopenh264, libjxl, libass,
  libbluray, libzmq, libssh, librist, libsrt, openal, vapoursynth, libplacebo,
  librsvg, lcms2, sdl2 and others (full string in the cache). Each is
  presumably linked into the DLLs, so the archive's licensing is the union of all of them,
  not just FFmpeg's. (The archive provides no separate licensing record for these.)
- `--enable-schannel`, `--enable-amf`, `--enable-ffnvcodec` mean vendor-API
  integrations; runtime availability depends on the machine.
- No `--toolchain=msvc` is present: this is a MinGW-w64 cross build.

### 1.4 Static PE observations (headers only; nothing executed)

- `bin/ffmpeg.exe` and the DLLs are `pei-x86-64` (x64 PE), CUI subsystem for
  the EXE. `objdump -p` import tables show the universal CRT
  (`api-ms-win-crt-*`), not `msvcrt.dll`; the DLLs additionally import
  `d2d1`, `DWrite`, `bcrypt`, `USP10`, `WS2_32` and similar system DLLs.
  Runtime requirements on the target Windows version are UNVERIFIED.
- `lib/avcodec.lib` etc. are GNU `ar` archives (`!<arch>`) holding PE
  members named like `libavcodec_avcodec_lib_t.o`, which looks like
  `dlltool`-style output rather than a Microsoft `lib.exe` archive. This is
  an observation of structure, not proof of the producing tool. If these are
  dlltool-made, the official platform documentation's `/OPT:NOREF` caveat
  applies to MSVC consumers. Whether MSVC `link.exe` accepts and loads
  against them is **UNVERIFIED** until a native probe.
- `.dll.a` files are MinGW import libraries; `.def` files are provided and
  could regenerate MSVC libraries, but that is an unperformed step.

## 2. Part B — still UNVERIFIED (not established by Part A)

| Gate | Status | What Part A does and does not show |
|:--|:--|:--|
| Source correspondence | **UNVERIFIED** | The commit `46d8f462ee…` named in the version string was recorded as an upstream FFmpeg commit (2026-09-30T18:29:59Z), 22 commits ahead and 0 behind tag `n9.0.2` (`ce8f11b9…`), so this is not the `n9.0.2` tag itself. The release contains **no source archive, patch set or build-script reference as an asset** (aux-asset list empty). The BtbN build-script commit, any patches, and the exact source of each statically embedded library are not tied to this archive by inspected evidence. |
| Per-component licensing | **UNVERIFIED** | Only FFmpeg's `LICENSE.txt` (LGPL v3) is shipped; the archive carries no notices for the embedded libraries. Each enabled library's license, version and exact source must be established from its own official source; some may bring conditions (patent, attribution, copyleft scope) that the `lgpl` label does not settle. No compliance conclusion is made. |
| Native ABI / import libraries | **UNVERIFIED** | `.dll.a` vs `.lib`, MSVC link/load, `/OPT:NOREF`, and struct layout versus the Rust bindgen build need native probes. |
| Runtime behavior | **UNVERIFIED** | Not executed. UCRT / Windows-version / GPU-API dependencies, DLL search behavior, and the capability list from the running build are unmeasured. |
| Media quality / encoder availability | **UNVERIFIED** | `h264_mf`/native `aac` availability in this build, color and quality behaviour, and performance are unmeasured; see [ADR 0033](../adr/0033-h264-export-baseline.md). |
| Redistribution of the artifact | **UNVERIFIED** | Hosting terms of a mutable releases page, retention (autobuilds expire/are replaced), and replacement-notice records are not settled; consider a self-hosted pinned mirror in the manifest. |
| Install-time / reproducibility | **UNVERIFIED** | No rebuild was attempted. |

## 3. Decision impact

**NO-GO for shipping is unchanged.** The candidate is a coherent single-build
shared set with a consistent hash chain, `--enable-version3` and no
`--enable-gpl`/`--enable-nonfree` in its declared configuration, which makes
it worth the full native campaign. It is not a verified artifact. Before any
adoption an owner-integrated qualification must close every Part B row,
record results in a manifest validated by the SP-02 tooling, and re-pin or
re-host the archive.

## 4. Reproduction (read-only)

1. Fetch the asset and `checksums.sha256` from the URL above; compare with
   `sha256sum` to §1.1.
2. List zip entries; reject absolute or `..` names; extract into a fresh
   empty directory outside the repository.
3. `sha256sum` each file and compare with the ledger; `objdump -p` (never
   run the binaries) for PE headers and imports; read `ffversion.h`.
