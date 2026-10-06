# SP-02 pinned BtbN archive: measured inspection report

Status: preparation evidence only. **Shipping remains NO-GO.** This report
records what was measured about one pinned candidate archive. It does not
adopt the archive, change the
[packaging ADR](../adr/0010-ffmpeg-artifact.md) or the
[profile ADR](../adr/0043-open-source-license.md), or certify license, ABI,
runtime or media quality. The corrected provenance audit for this candidate is
in PR #12 (`c2821094518081815cd2aa493862d30e8c8e1812`), which is not merged at
this report's base, so it is cited by commit and not linked.

The sanitized per-file hash ledger is
[`SP-02-btbn-20261005-sha256.txt`](SP-02-btbn-20261005-sha256.txt). No binary,
archive or extracted file is committed.

## 1. Scope and method

- Candidate: `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` from the
  BtbN/FFmpeg-Builds release `autobuild-2026-10-05-13-07`:
  `https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-10-05-13-07/ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip`
- One download of the archive and of the release's `checksums.sha256` happened
  on 2026-10-06 (completed 21:08:06Z; release metadata rechecked 21:09:37Z).
  They went into an owner-local qualification cache outside the repository
  (`sp02-btbn-20261005/`). This report reuses that cache. Nothing was
  downloaded again.
- The archive was listed before extraction and then extracted only into that
  cache.
- No binary was executed, linked, loaded or built against. No media was
  processed. No user media was accessed.
- Binary content was read only in bounded ways:
  - PE headers (first 4 KiB of each EXE/DLL).
  - The first 8 bytes of two import libraries.
  - One exact-bytes search of `avutil-61.dll` for the recorded configure
    string.

  No broad `strings` scan of DLLs was performed.
- Authors:
  - Inspection and cache: Claude Code, Sonnet 5.5 (`claude-sonnet-5-5`).
  - This report: Claude Code, Opus 5.5 (`claude-opus-5-5`), recovered from an
    interrupted run, using only the cached evidence plus the bounded
    re-verification above.

## 2. Measured: archive identity

| Item | Value |
|:--|:--|
| Archive size | 77229628 bytes |
| Archive SHA-256 (computed) | `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` |
| GitHub release API asset digest | `sha256:a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` (equal) |
| Entry in release `checksums.sha256` (line 20) | `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` (equal) |
| `checksums.sha256` SHA-256 (computed) | `72f2300b3cf2cbd6747e2f7027db293d9b7953e4bb27417bc2c688cfe3dfb0c1` |
| GitHub release API digest of `checksums.sha256` | `sha256:72f2300b3cf2cbd6747e2f7027db293d9b7953e4bb27417bc2c688cfe3dfb0c1` (equal) |
| Asset timestamp (recorded API metadata) | 2026-10-05T13:08:03Z |
| Release published (recorded API metadata) | 2026-10-05T13:08:43Z; draft and prerelease flags recorded `false` |
| Release `target_commitish` (API) | `master` (a branch name, not a pinned commit) |

All three digests agree. That shows only that the bytes are the ones the
publisher posted. It does not show how they were built.

## 3. Measured: content inventory

The archive has 238 entries: 224 files and 14 directories. All 224 files
are covered by the ledger.

| Group | Files |
|:--|--:|
| `bin/*.dll` (avcodec-63, avdevice-63, avfilter-12, avformat-63, avutil-61, swresample-7, swscale-10) | 7 |
| `bin/*.exe` (ffmpeg, ffprobe, ffplay) | 3 |
| `lib/*.lib` | 7 |
| `lib/*.dll.a` | 7 |
| `lib/*.def` | 7 |
| `lib/pkgconfig/*.pc` | 7 |
| `include/` headers (7 library directories) | 145 |
| `doc/` (HTML and CSS) | 35 |
| `presets/*.ffpreset` | 5 |
| `LICENSE.txt` | 1 |
| **Total** | **224** |

Other measured content facts:

- The archive's only license or notice file is `LICENSE.txt`. The listing
  contains no other `LICENSE`, `COPYING`, `NOTICE` or `README` file.
- `bin/` holds only the seven FFmpeg library DLLs and three FFmpeg tools. No
  separately named third-party DLL is present.
- All ten EXE/DLL files have a `PE\0\0` signature, machine `0x8664` (AMD64)
  and optional-header magic `0x20b` (PE32+). The DLL flag is set on the seven
  libraries. The header subsystem field is 3 (console) on all ten.
- `include/libavutil/ffversion.h` defines
  `FFMPEG_VERSION "n9.0.2-22-g46d8f462ee-20261005"`.
- pkg-config library versions:

  | Library | Version |
  |:--|:--|
  | avutil | 61.1.102 |
  | avcodec | 63.1.102 |
  | avformat | 63.1.102 |
  | avdevice | 63.1.102 |
  | avfilter | 12.1.102 |
  | swresample | 7.1.102 |
  | swscale | 10.1.102 |

  The DLL file-name majors match these.
- `lib/avutil.lib` and `lib/libavutil.dll.a` both begin with the `!<arch>\n`
  archive signature. That signature does not identify which tool produced
  each file and says nothing about MSVC compatibility.

### Selected hashes (full set in the ledger)

| File | Bytes | SHA-256 |
|:--|--:|:--|
| `LICENSE.txt` | 7651 | `da7eabb7bafdf7d3ae5e9f223aa5bdc1eece45ac569dc21b3b037520b4464768` |
| `bin/avcodec-63.dll` | 91137024 | `d2b16eef646aafff021ad2fffbe400c05cf015a161aefe4ad7e5ae17e9f62220` |
| `bin/avdevice-63.dll` | 4948480 | `1ad420665e802e94e000133391036844071eac49925c2c591cc9541b97f6128a` |
| `bin/avfilter-12.dll` | 31540224 | `7b8236c0c5bfdfc7ca09f877dff7de67bb966b3f667043093676d6752416943a` |
| `bin/avformat-63.dll` | 22769664 | `317de172eb3ed458dabf1e7006bcc554daad9d32079717316adf5ae828f5535c` |
| `bin/avutil-61.dll` | 3016704 | `7e89c3756c65c9ff264d43433b22aa3058f06546ee4092bd124b7ef81de6b33e` |
| `bin/swresample-7.dll` | 734720 | `eef624305c5a8f48553d5956189cb1f64eef5603616f36f67256cbd26ef91c44` |
| `bin/swscale-10.dll` | 2332160 | `38ded09b3c330fabbf18d343bd09de3a0747ef57e2b9814ceb4ff901ec14fcb3` |
| `bin/ffmpeg.exe` | 540160 | `2dfb454b8cc9db3b7eefed46ec853eaa65cf64361fe735e54d2c51d7a22e64df` |
| `bin/ffprobe.exe` | 229888 | `83c5010bc4fd178c8295712cc23f0b6893cadd6b77526b8b0b3665aeb387ae8d` |
| `bin/ffplay.exe` | 19133440 | `876bb1ee2d386535d085ab8139469160c5b3b3812040268c999ad7c9c945ffb5` |

### Ledger format and integrity

- Each ledger line is `<sha256>  <bytes>  <archive-relative path>`. The
  extended `size` column means it is **not** directly `sha256sum -c` input.
- The ledger contains only archive-relative paths. It has no local machine
  paths, URLs, signed download tokens or response headers.
- The ledger file is byte-identical to the cached original. SHA-256 of
  `SP-02-btbn-20261005-sha256.txt`:
  `d3514d391e187ad3ab1e2256c2f6c853b0328a2ffc73c600e4e21b3ad97fcc16`.
- Re-verification on 2026-10-06 used the cached extraction:
  - All 224 hashes matched (`sha256sum -c`, exit 0, after projecting to the
    two-column form).
  - All 224 sizes matched.
  - The ledger's path and size set equals the archive listing's file entries.

## 4. Measured: license text and recorded configuration

- **`LICENSE.txt` is the GNU Lesser General Public License, Version 3, 29 June
  2007** (header read directly).
- The configure string is in the cached note `configure_string.txt` (1971
  bytes).
  - The same string occurs as an exact, NUL-delimited byte sequence inside
    `bin/avutil-61.dll`, at file offset 2541440. That is where FFmpeg embeds
    its configuration string.
  - It contains `--enable-version3`, `--enable-shared --disable-static`,
    `--target-os=mingw32`, `--cross-prefix=x86_64-w64-mingw32-` and
    `--extra-version=20261005`.
  - It contains neither `--enable-gpl` nor `--enable-nonfree`.
  - Configure options that would turn on commonly GPL-only components are
    passed as disabled. Examples include `--disable-libx264`,
    `--disable-libx265`, `--disable-libxvid`, `--disable-librubberband`,
    `--disable-libvidstab` and `--disable-frei0r`.
  - It enables many external libraries and interfaces. Examples include
    libdav1d, libaom, librav1e, libsvtav1, libvvenc, libopenh264, libvpx,
    libmp3lame, libopus, librsvg, libharfbuzz, libass, libplacebo, gmp,
    chromaprint, libzmq, libssh, libsrt, libvpl, amf, ffnvcodec/cuda-llvm,
    opencl, vulkan, vapoursynth, lv2, sdl2 and openal.
  - It passes `--pkg-config-flags=--static`.
- Accurate summary: the build's embedded configuration declares an LGPL
  version 3 FFmpeg configuration (`--enable-version3`, no `--enable-gpl` or
  `--enable-nonfree`), and the archive ships the LGPLv3 text. That is a
  statement about FFmpeg's own declared configuration. It is **not** a
  statement about every component compiled into the binaries.
- Recorded upstream metadata (cached notes, metadata only, not source
  inspection):
  - FFmpeg commit `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` (2026-09-30,
    "avfilter/vf_scale_cuda: consider chroma subsampling for scaling
    decisions").
  - The `n9.0.2` tag ref was recorded as
    `ce8f11b9fac4cd7ccfb41ca7c01bc17f5cda8cc3`.
  - A comparison recorded `46d8f462` as 22 commits ahead and 0 behind that
    tag, which is consistent with the `n9.0.2-22-g46d8f462ee` version string.
    The exact repository and query used for the comparison were not preserved
    in the notes.

## 5. Not verified (open qualification gates)

Each of the following is **UNVERIFIED**. Nothing in sections 2–4 closes any of
them.

1. **Source correspondence.**
   - The version string, the commit-prefix match and the embedded configure
     string identify the declared FFmpeg revision and configuration.
   - No rebuild or reproducibility check was done, and no source archive was
     compared, so nothing proves that these binaries were built from that
     source.
   - The release targets the mutable `master` branch.
   - Whether a specific BtbN recipe commit (PR #12 cites `9acad4a9`) and a
     specific build-toolchain image actually produced this release is an
     open provenance gap. This report has no cached evidence for it.
   - The cached auxiliary-asset query result is empty, but its filter was
     not preserved. A source or third-party inventory on the release is
     therefore **not established** either way.
2. **Per-component licensing and notices.**
   - The archive ships one LGPLv3 text and no third-party notice or source
     inventory.
   - Which external libraries are actually incorporated into which DLL, and
     under what licenses, was not analysed (no import, export or symbol
     analysis).
   - The absence of third-party DLLs and the `--static` pkg-config flag do
     **not** establish that the externals are statically linked.
   - The configure flags do **not** establish that GPL or non-free code is
     absent from the binaries.
   - Default-profile (`lgpl`) compliance under ADR 0043 is not established.
     Neither is redistribution legality, replacement or notice obligations,
     or patent position.
3. **MSVC ABI and import libraries.**
   - Both `.lib` and `.dll.a` (plus `.def`) are present.
   - Which tool produced the `.lib` files was not determined.
   - It was not tested whether MSVC can link against them, or whether the
     headers and struct layouts match the Rust `aero-media` FFI expectations.
   - This waits for native probes after owner integration of PR #4, PR #10
     and PR #12.
4. **Native runtime.**
   - Nothing was executed.
   - Load behaviour on clean Windows 11, the C-runtime and system-DLL
     dependencies, DLL replacement behaviour and startup ABI checks are
     untested.
5. **Media capability and quality.**
   - No encode, decode, hardware-path, GPU-less or quality/performance test
     was run.
   - Every SP-02 media gate in the [roadmap](../ROADMAP.md) remains open.

## 6. Verdict

The archive's identity and content are measured and hash-pinned. Its
declared FFmpeg configuration is LGPLv3 (`--enable-version3`). The archive is
**not** qualified: source correspondence, per-component licensing and
notices, MSVC ABI, native runtime and media quality are all unverified.
**Shipping remains NO-GO.**
