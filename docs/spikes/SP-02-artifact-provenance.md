# SP-02 — FFmpeg artifact provenance: focused primary-source evidence audit

Status: **evidence audit complete (documentation only); corrected once after
independent review (verdict REQUEST_CHANGES: findings M1, M2, m1 — all
addressed in this revision)**. No artifact was adopted, no binary or archive
was fetched, no build or benchmark was run, and no media quality claim is
made. This is the failed-audit recovery report for the default (`lgpl`)
build profile's FFmpeg artifact. It does not implement manifest
schemas/validator/loader (separate task), does not reopen accepted
architecture, and makes no legal determination.

- Original audit window (local clock): **2026-10-05, 20:00–20:08 UTC**.
  Claims first verified there keep that window.
- Correction re-verification window (local clock): **2026-10-05,
  ~20:40–20:50 UTC** (later session, same day): newly cited primary records
  fetched and the reviewer's primary-URL claims independently re-checked.
  Correction disposition: **M1** — the categorical MinGW/MSVC import-library
  exclusion and regeneration prohibition are replaced with an explicit
  unverified MSVC consumption/generation gate (§3, §5, §6, §7, §8);
  **M2** — package/redistribution negatives are narrowed to verified
  release-asset facts; uninspected archive contents and source delivery
  remain acceptance gaps, not proven absence or compliance conclusions
  (§5, §6, §8); **m1** — pinned-release claims now cite commit-qualified
  URLs (scripts commit `9acad4a…`) or the dated release itself, and
  mutable-head pages are labeled current-survey only (§5, §8, §11).
- Prepared by: model **Gemini 3.1 Pro (High)** as configured for this session
  (per task instruction; the root review treats this output as a different
  vendor). No subagents or background tasks were used.
- Governing requirements: [AGENTS.md](../../AGENTS.md),
  [ADR 0010](../adr/0010-ffmpeg-artifact.md),
  [ADR 0026](../adr/0026-lgpl-default.md),
  [ADR 0043](../adr/0043-open-source-license.md),
  [ROADMAP SP-02](../ROADMAP.md#phase-0--prove-the-boundaries),
  [VIDEO_ENGINE — FFmpeg build profiles](../VIDEO_ENGINE.md#ffmpeg-build-profiles-and-licensing).

## 1. Requirement under audit

The default profile needs one **coherent Windows x64 shared artifact set from
one pinned build**: `ffmpeg.exe` + `ffprobe.exe`, libav DLLs, headers,
**MSVC import libraries**, plus source/build/per-file license + SHA-256 +
notices/replacement records ([ADR 0010](../adr/0010-ffmpeg-artifact.md)).
The default `lgpl` profile excludes GPL/AGPL/non-commercial dependencies and
`--enable-gpl`/`--enable-nonfree`; the optional `gpl` profile (x264/x265,
[ADR 0043](../adr/0043-open-source-license.md)) is separate and is never part
of the default. Mixing artifacts from different builds, and silently
substituting MinGW import libraries for MSVC libraries, are prohibited.

## 2. Method and evidence rules

- **VERIFIED (source)** = the cited primary page/record, fetched in the
  access window, states the fact. It says nothing about runtime success.
- **UNVERIFIED** = not established by fetched primary evidence; recorded as a
  gap, never guessed as a pass.
- No binaries were fetched: **no independently computed SHA-256, ABI check,
  or runtime capability claim is made anywhere in this report**. Hash values
  recorded here are publisher-supplied metadata only (§5); raw per-file hash
  fields are unknown unless publisher evidence supplies them (see §8).
- Encoder/source/workflow enablement of `h264_mf`/AAC is **configuration
  evidence only, not runtime success**. Licensing is concluded only from the
  publisher's own records and FFmpeg's official legal page — never from an
  archive filename, variant label, or encoder listing.
- Publisher survey is bounded by the official
  [FFmpeg download page](https://ffmpeg.org/download.html), which links
  exactly two Windows EXE publishers (gyan.dev and BtbN); both were audited
  (the two-plublisher limit). Search was timeboxed; no other publisher was
  surveyed and no unofficial blog claim was used.
- Citations for pinned-release claims use commit-qualified URLs (the dated
  release's build-scripts commit) or the dated release itself; mutable-head
  pages (repo landing, releases list, wiki) are labeled current-survey
  observations and are never used as evidence of what a dated build used.

## 3. Official FFmpeg metadata (primary sources)

- **VERIFIED (source):** current stable release is **FFmpeg 9.0.2 "Lei",
  released 2026-09-18** (latest stable of the 9.0 release branch, cut
  2026-06-26); library set: libavutil 61.1.102, libavcodec 63.1.102,
  libavformat 63.1.102, libavdevice 63.1.102, libavfilter 12.1.102,
  libswscale 10.1.102, libswresample 7.1.102. 8.1.3 "Hoare" (2026-09-21) is
  the latest 8.1-branch stable. Signed source tarball
  `https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz` with PGP signature (key
  `FCF986EA15E6E293A5644F10B4322F04D67658D8`) and post-quantum signature.
  "FFmpeg only provides source code"; Windows EXE builds are delegated to
  gyan.dev and BtbN.
  [Download page](https://ffmpeg.org/download.html), accessed 2026-10-05.
- **VERIFIED (source):** FFmpeg is **LGPL-2.1-or-later** by default; optional
  GPL parts (enabled with `--enable-gpl`) make all of FFmpeg GPL;
  `--enable-nonfree` makes it non-redistributable. The official compliance
  checklist requires: compile **without** `--enable-gpl` and
  `--enable-nonfree`; dynamic linking (DLLs on Windows); distribute the
  source; **source must correspond exactly to the distributed binaries**;
  record the configure line; host source with the binaries; notices in
  about/EULA; DLL renaming only by prefix/suffix; repeat for every external
  LGPL library; "Make sure your program is not using any GPL libraries
  (notably libx264)". The page itself describes the checklist as "not the
  only way to comply with the license, but … the easiest" — one compliance
  approach, not the sole legal test. A patent mini-FAQ disclaims legal
  advice.
  [Legal page](https://ffmpeg.org/legal.html), accessed 2026-10-05.
- **VERIFIED (source):** the `n9.0.2` tag contains the MediaFoundation
  encoders `h264_mf`, `hevc_mf`, `av1_mf` (video) and `aac_mf`, `ac3_mf`,
  `mp3_mf` (audio), with the `hw_encoding` AVOption ("Force hardware
  encoding", **default 0**, i.e. the software route is the source-level
  default), NV12/YUV420P input pixel formats, and dynamic `mfplat.dll`
  loading with the in-source comment "Windows N editions does not provide
  MediaFoundation by default". The file is LGPL-2.1+.
  [mfenc.c at n9.0.2](https://github.com/FFmpeg/FFmpeg/blob/n9.0.2/libavcodec/mfenc.c),
  fetched 2026-10-05. Configuration evidence only.
- **VERIFIED (source):** the native LGPL `aac` encoder exists at `n9.0.2`
  (`ff_aac_encoder`, default profile AAC-LC, FLTP, 1024-sample frames).
  [aacenc.c at n9.0.2](https://github.com/FFmpeg/FFmpeg/blob/n9.0.2/libavcodec/aacenc.c),
  fetched 2026-10-05. Configuration evidence only.
- **VERIFIED (source, correction session):** the official platform
  documentation documents building FFmpeg with **MSVC** (`./configure
  --toolchain=msvc`, MSVC 2019 16.8 or later; shared libraries via adding
  `--enable-shared`, which under MSVC/ICL automatically disables static) and
  **linking to FFmpeg with MSVC** (§4.2.1): import libraries created by
  `dlltool` are usable with MSVC but require `References to No
  (/OPT:NOREF)` or the resulting binaries fail at runtime (upstream
  binutils bug 12633) — a caveat that does not apply to import libraries
  generated by `lib.exe`, whose documented procedure generates them from the
  matching `.def` files (`lib /machine:i386 /def:..\lib\foo-version.def
  /out:foo.lib`).
  [Platform documentation §4.2/§4.2.1](https://ffmpeg.org/platform.html),
  accessed 2026-10-05 (correction session). Procedure evidence only.
- **VERIFIED (source, correction session):** the pinned `n9.0.2` `configure`
  mingw32 target branch (shared builds) itself emits an extra `.lib` per DLL
  — via `lib.exe -def:` on the build-generated `.def` when `lib.exe` is
  available, otherwise via `dlltool -d:` — and installs the
  `.lib`/`.def`/`.dll.a` set beside the DLL. A MinGW-cross shared build
  therefore does not categorically exclude toolchain-generated import
  libraries; which producer generated a given artifact's `.lib` files is a
  per-artifact fact, not something implied by the toolchain label.
  [configure at n9.0.2](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.2/configure),
  accessed 2026-10-05 (correction session). Procedure evidence only.
- **INACCESSIBLE (unchanged):** the official trac MSVC compilation guide
  `https://trac.ffmpeg.org/wiki/CompilationGuide/MSVC` remains protected by
  an Anubis proof-of-work challenge (two attempts, including `?format=txt`).
  It is no longer treated as absence of a primary MSVC procedure: the
  accessible official platform documentation and the pinned `configure`
  above supply primary records. What stays UNVERIFIED is the MSVC
  import-library consumption/generation, link and load of any concrete
  artifact (no build or binary this session).

## 4. Candidate 1 — gyan.dev (audited; proven NOT an LGPL publisher)

Primary record:
[gyan.dev/ffmpeg/builds](https://www.gyan.dev/ffmpeg/builds/), page v59,
accessed 2026-10-05.

Proven inventory/flags/provenance:

- Release builds track **9.0.2** (build dated 2026-09-19), from FFmpeg source
  commit [`946fcce07b`](https://github.com/FFmpeg/FFmpeg/commit/946fcce07b);
  `.ver` and `.sha256` sidecar files are published per package; a shared
  variant exists: `ffmpeg-release-full-shared.7z` "with development files".
- Builds use the MSYS2 **UCRT64** toolchain; Windows 10+ target (7/8 with
  UCRT). MediaFoundation encoder interfaces (H.264, HEVC, AAC, AC-3, MP3)
  have been included since changelog entry 029 (2021-12-27) — configuration
  evidence only.

Decisive finding (license, from the publisher's own page):

- **"All builds are 64-bit, static and licensed as GPLv3; the release full
  variant is also available as a shared build with development files."** The
  essentials/full library lists include `libx264`, `libx265` (GPL), and
  `mediafoundation` in the hardware list.
- **No LGPL FFmpeg build variant is offered at all.** gyan.dev is therefore
  **not a plausible default-profile LGPL publisher** — the shared build is
  GPLv3, so it cannot enter the `lgpl` profile in any form (same status as
  the installed 9.0.1 gyan GPL probe build on this machine: development
  probes only, never a shipping dependency). The LGPLv3 tools package is
  supplementary CLI tooling, not the FFmpeg libraries.

## 5. Candidate 2 — BtbN/FFmpeg-Builds (audited; partial evidence)

Primary records. Dated-build citations are pinned: variant scripts and
build-image files are cited at the dated release's build-scripts commit
`9acad4a9ef1583096af7836cc1e9c8cbcb4d3950` (shown by the dated release page),
and the dated release is cited directly. Pinned, fetched in the correction
window (2026-10-05, ~20:40–20:50 UTC):
[variants/defaults-lgpl.sh](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/defaults-lgpl.sh),
[variants/defaults-lgpl-shared.sh](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/defaults-lgpl-shared.sh),
[variants/windows-install-shared.sh](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/windows-install-shared.sh),
[images/base-win64/Dockerfile](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/images/base-win64/Dockerfile),
[.github/workflows/build.yml](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/.github/workflows/build.yml),
[README.md](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/README.md),
the [dated release page](https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-10-05-13-07)
and its [asset inventory](https://github.com/BtbN/FFmpeg-Builds/releases/expanded_assets/autobuild-2026-10-05-13-07).
Mutable-head pages fetched in the original window (current-survey
observations only, not evidence of what the dated build used): the
[repo landing](https://github.com/BtbN/FFmpeg-Builds), the
[releases list](https://github.com/BtbN/FFmpeg-Builds/releases)
and the [wiki](https://github.com/BtbN/FFmpeg-Builds/wiki).

Proven inventory/flags/provenance:

- Variant catalogue (pinned README at `9acad4a`): **`win64 lgpl-shared`**
  ("Lacking libraries that are GPL-only. Most prominently libx264 and
  libx265") with the `9.0` release-branch addin ("to build from the
  respective release branch instead of master"); Windows x86_64 auto-builds
  run daily (12:00 UTC) in Docker and are auto-released on success;
  retention: last 14 daily builds, last monthly build kept two years, plus a
  floating `latest` tag (`ffmpeg-n9.0-latest-win64-lgpl-shared-9.0.zip`,
  original-window observation). README statement: "The minimum supported
  version is Windows 10 22H2, no guarantees on anything older" (publisher
  statement; Windows 11 behavior still UNVERIFIED — see the gaps below).
- A pinned dated release exists:
  `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` (73.7 MiB) under
  tag `autobuild-2026-10-05-13-07` (released 2026-10-05 13:08 by the
  workflow; FFmpeg source state **n9.0.2 + 22 commits `g46d8f462ee`** on the
  release/9.0 branch; the release page shows the build-scripts commit
  **`9acad4a`** — full hash `9acad4a9ef1583096af7836cc1e9c8cbcb4d3950` as
  cited above). Publisher-supplied, archive-level evidence (dated asset
  inventory, correction session): a `checksums.sha256` asset (5.59 KB) with
  per-archive SHA-256 for every asset, including for this exact zip
  `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933`
  (73.7 MB, 2026-10-05T13:07:56Z). No archive was fetched; these are
  publisher metadata, not inspected contents.
- LGPL variant workflow flags (VERIFIED from the pinned variant files at
  `9acad4a`): `FF_CONFIGURE="--enable-version3 --disable-debug"` plus
  `--enable-shared --disable-static`, `LICENSE_FILE="COPYING.LGPLv3"` —
  i.e. **LGPLv3 via `--enable-version3`, with no `--enable-gpl` and no
  `--enable-nonfree`** in the variant record. Defaults otherwise
  auto-detect; the final configure line of an actual binary is not recorded
  here (no binary fetched). The per-dependency set lives in `scripts.d/`
  (one file per package, per the pinned README); those package files at
  `9acad4a` were **not enumerated this session** — the dependency/configure
  chain is pinned at variant/toolchain level and explicitly incomplete at
  per-dependency level.
- Package layout (VERIFIED from the pinned `windows-install-shared.sh` at
  `9acad4a`; intended inventory only): `bin/` ← `bin/*.{exe,dll}`;
  `lib/` ← `bin/*.lib` + `lib/*.{def,dll.a}` + pkgconfig (prefix rewritten);
  `include/`; `doc/` ← `share/doc/ffmpeg/*` (copied wholesale, individual
  documents not enumerated); `presets/`. Actual archive contents were not
  inspected.
- Toolchain (VERIFIED from the pinned `images/base-win64/Dockerfile` at
  `9acad4a`): crosstool-NG **MinGW-w64 GCC** cross toolchain
  `x86_64-w64-mingw32` (`FFBUILD_TARGET_FLAGS` includes
  `--target-os=mingw32`; `DLLTOOL`/`GENDEF` exported; Rust target
  `x86_64-pc-windows-gnu`).
- The repo's own scripts are MIT-licensed; the wiki contains only
  Home/Latest pages (no linking documentation) — original-window,
  mutable-head survey statements.

Missing/unverified (explicit gaps):

- **MSVC import-library consumption/generation: UNVERIFIED (evidence gate,
  not a categorical exclusion).** The package's import libraries are
  MinGW-w64 cross-toolchain outputs (`.dll.a`, MinGW `.lib`, `.def`). The
  producer/toolchain label alone proves neither absence of usable import
  libraries nor link/runtime incompatibility: the pinned `n9.0.2`
  `configure` mingw32 shared branch itself emits an extra `.lib` via
  `lib.exe` or `dlltool` from the same build's `.def` exports, and the
  official platform documentation documents MSVC use of dlltool import
  libraries (with `/OPT:NOREF`) and generation of import libraries with
  `lib.exe` from matching `.def` files (both §3). UNVERIFIED for this
  candidate: which producer actually generated the shipped `.lib` files;
  whether MSVC `link.exe` links and loads them (or matching import
  libraries derived from the same pinned build's exports with recorded
  generation); and the app-side startup ABI check. ADR 0010 prohibits
  mixing artifacts from unrelated builds and silently substituting MinGW
  import libraries for MSVC libraries; it does not prohibit a recorded,
  matching derivation from the same pinned build's exports audited as part
  of one coherent set. No such derivation is claimed here — none was
  inspected or tested, and acceptance of any such set still requires the
  full MSVC link/load evidence and records below.
- **Per-file license and hash records: not established (acceptance gap).**
  Verified: release records are archive-level (per-archive SHA-256 plus the
  `checksums.sha256` asset; see the pinned-release bullet above). The
  archive itself was not inspected, so whether the package interior
  carries per-file license manifests or per-file hashes is UNVERIFIED — a
  mandatory acceptance gap, not proven absence. Raw per-file hash fields:
  unknown.
- **Source correspondence: not established (acceptance gap).** Verified:
  no FFmpeg source archive appears among the dated release assets (the
  generic "Source code (zip/tar.gz)" assets, dated 2026-10-03, are the MIT
  build-scripts repo), and the binaries correspond to a git state
  (`n9.0.2-22-g46d8f462ee`), not to the signed 9.0.2 tarball. Not
  established: the archive's interior (e.g. `doc/`, license text) and the
  publisher's other distribution channels — a matching
  source/configure-record bundle (checklist items 3, 4, 6, 8) may or may
  not exist there. Item 6 (configure record) in particular cannot be
  declared absent inside an uninspected binary/package. These remain
  mandatory acceptance gaps for redistribution; no publisher compliance
  failure or legal violation is claimed — the official checklist page
  itself describes the checklist as one (the easiest) way to comply, not
  the only way.
- **Binary contents UNVERIFIED** (no binaries fetched): ffprobe.exe
  presence, exact DLL set, headers, and whether `h264_mf`/`aac` are compiled
  into the win64-lgpl-shared artifact. Encoder listing or variant flags are
  not runtime evidence.
- Windows 11 x64 runtime behavior, N editions, startup ABI compatibility:
  UNVERIFIED.

## 6. Go/no-go

- **gyan.dev: NO-GO for the default profile** — proven, from the publisher's
  own page, that it publishes no LGPL FFmpeg build at all (all builds,
  including the only shared variant, are GPLv3).
- **BtbN `win64-lgpl-shared` 9.0 autobuild: NO-GO as the shipped
  `third_party` coherent set, pending evidence.** The LGPL shared Windows
  x64 build provably exists as a pinned dated release, but the acceptance
  record for it currently lacks: verified MSVC import-library
  consumption/generation (§5 gap 1), per-file license/hash records
  (§5 gap 2), and a matching source/configure bundle (§5 gap 3). This
  NO-GO records missing evidence; it is not a categorical impossibility
  claim: the published candidate could in principle be completed to a
  coherent audited set — e.g. matching import libraries derived from the
  same pinned build's exports with recorded generation, plus the per-file
  records and source bundle — subject to MSVC link/load verification on
  Windows, all ADR 0010 gates and coordinator acceptance. No such
  completion is claimed or tested here. (It remains a legitimate
  dev-probe/reference artifact, like the installed GPL gyan build.)
- **Consequence (per ROADMAP SP-02 failure rule: "No artifact → own CI
  build"):** the default profile proposes a **reproducible own-CI build from
  pinned FFmpeg source** (§7) as a recommended option, alongside any coherent
  inspected pinned publisher artifact that can satisfy the same gates.
  ADR 0010 mandates a coherent audited artifact, not exclusively an own-CI build.
  The optional `gpl` profile (x264/x265) is
  built and audited separately per ADR 0043 and is never part of this
  default-profile evidence; BtbN's `gpl 9.0` variant is at most a
  configuration reference for that separate profile.

## 7. Own-CI-build requirements checklist (locked inputs)

1. **Pinned source:** `ffmpeg-9.0.2.tar.xz` from
   `https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz`, PGP-verified with key
   `FCF986EA15E6E293A5644F10B4322F04D67658D8` (optionally the PQ
   signature); record the tarball SHA-256 at fetch time. **[unresolved: raw
   tarball SHA-256 not yet recorded — no binary fetched this session]**
2. **Toolchain:** Windows-native MSVC (VS Build Tools + Windows SDK) on a
   Windows CI runner, per ARCHITECTURE's Ruling 4. The official primary
   procedure is now documented and cited (§3): `./configure
   --toolchain=msvc` with `--enable-shared` (which automatically disables
   static under MSVC), import libraries generated with `lib.exe` from the
   build's `.def` files (the dlltool alternative requires `/OPT:NOREF`;
   the pinned `configure` mingw branch shows both producers). **[
   unresolved: the exact pinned MSVC build invocation and dependency set
   for our own CI, and MSVC link/load verification of the produced
   artifact — no build was run this session]**
3. **Locked configure flags (default `lgpl` profile):** no `--enable-gpl`,
   no `--enable-nonfree`; `--enable-shared --disable-static`; keep the
   required routes (MediaFoundation encoders, d3d11va/dxva2, NVENC/QSV/AMF
   runtime interfaces per ADR 0010/VIDEO_ENGINE). **[unresolved: LGPL
   version choice — LGPL-2.1+ (no `--enable-version3`, FFmpeg default) vs
   LGPLv3 (`--enable-version3`, as BtbN's variant does)]**. Record the exact
   configure line and a zero-diff (or `git diff`) against the pinned tag.
4. **Dependencies:** minimal external set; each pinned with version,
   upstream URL, license recorded (LGPL checklist item 17); no GPL
   (x264/x265) or nonfree (fdk-aac) inputs; native `aac` only.
5. **Outputs from the single pinned build:** `ffmpeg.exe`, `ffprobe.exe`,
   `av*` DLLs, headers, **MSVC import libraries**; per-file SHA-256
   manifest; per-file license record; build log; notices (about/EULA
   wording per checklist items 9–14); LGPL replacement instructions (DLLs
   beside the app, renameable only by prefix/suffix per item 16).
6. **Distribution:** host source archive + build/configure record with the
   binaries (checklist items 3–8), published with AeroDirector releases;
   DLLs beside `AeroDirector.exe` and replaceable (ADR 0010).
7. **Verification on Windows (native suite, §9):** startup libav ABI check
   against the manifest, then the ROADMAP SP-02 checks. (The manifest
   validator itself is a separate task.)
8. **Binding:** `ffmpeg-next` 9.0.0 exists on crates.io (registry
    max-stable version; API re-verified in the correction session,
    `max_stable_version: "9.0.0"`, accessed 2026-10-05); its compatibility
    with the built FFmpeg 9.0.2 artifact is UNVERIFIED — the raw-binding
    fallback stays inside `aero-media` per ADR 0010.

## 8. Machine-readable evidence table

```csv
field,primary_url,revision_or_label,supported_claim,gap
ffmpeg_stable_release,https://ffmpeg.org/download.html,FFmpeg 9.0.2 Lei 2026-09-18,9.0.2 is the current stable release with libavcodec 63.1.102; signed source tarball and PGP key published,none for version metadata
ffmpeg_source_only,https://ffmpeg.org/download.html,2026-10-05,FFmpeg itself provides only source code; Windows EXEs are delegated to gyan.dev and BtbN,survey bounded to those two publishers
ffmpeg_license_default,https://ffmpeg.org/legal.html,2026-10-05,default LGPL-2.1+; --enable-gpl makes all GPL; --enable-nonfree unredistributable,none for license statement
ffmpeg_lgpl_checklist,https://ffmpeg.org/legal.html,2026-10-05,no gpl/nonfree flags; DLL linking; source must correspond exactly; configure line recorded; notices; DLL renaming rule; no GPL libs notably libx264; page describes the checklist as one (easiest) way not the only way,checklist is advice; compliance must be built and evidenced by AeroDirector
h264_mf_source,https://github.com/FFmpeg/FFmpeg/blob/n9.0.2/libavcodec/mfenc.c,tag n9.0.2,h264_mf/hevc_mf/av1_mf/aac_mf/ac3_mf/mp3_mf encoders exist; hw_encoding option default 0; mfplat.dll dynamic load with N-edition comment,configuration evidence only; runtime success unverified
native_aac_source,https://github.com/FFmpeg/FFmpeg/blob/n9.0.2/libavcodec/aacenc.c,tag n9.0.2,native LGPL aac encoder exists with AAC-LC default,configuration evidence only
ffmpeg_platform_msvc,https://ffmpeg.org/platform.html,sections 4.2 and 4.2.1 (correction session 2026-10-05),MSVC builds via --toolchain=msvc with --enable-shared (shared disables static under MSVC); MSVC can use dlltool import libraries with /OPT:NOREF; lib.exe generates import libraries from matching .def files,procedure evidence only; MSVC link/load of any concrete artifact still unverified
ffmpeg_configure_mingw_libs,https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.2/configure,tag n9.0.2,mingw32 shared branch emits an extra .lib via lib.exe when available otherwise dlltool from the same build .def; installs .lib + .def + .dll.a beside the DLL,producer label alone neither establishes nor excludes MSVC-consumable import libraries; actual producer of a shipped .lib unverified
msvc_official_guide,https://trac.ffmpeg.org/wiki/CompilationGuide/MSVC,inaccessible,NO CLAIM,wiki blocked by Anubis anti-bot challenge; superseded as the MSVC procedure record by the accessible platform documentation and pinned configure rows above
gyan_license,https://www.gyan.dev/ffmpeg/builds/,page v59 2026-07-16,all gyan builds including the only shared variant are GPLv3; libx264/libx265 included; no LGPL variant offered,ruled out for default profile by publisher statement
gyan_provenance,https://www.gyan.dev/ffmpeg/builds/,release 9.0.2 build 2026-09-19,9.0.2 shared package exists with .ver/.sha256 sidecars from source commit 946fcce07b,moot for default profile; no MSVC import libs documented either
btbn_variants,https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/README.md,scripts commit 9acad4a,win64 lgpl-shared variant with 9.0 release-branch addin; daily 12:00 UTC auto-builds auto-released on success; retention last 14 dailies + monthly two years; Windows minimum Windows 10 22H2 (publisher statement),final configure line of any binary unverified; per-dependency scripts.d files not enumerated
btbn_pinned_build,https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-10-05-13-07,ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip,LGPL shared Windows x64 zip from FFmpeg 9.0.2+22 commits; release page shows scripts commit 9acad4a; publisher-supplied archive sha256 a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933,binary contents unverified; no archive or binary fetched; archive hash is publisher metadata
btbn_lgpl_flags,https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/defaults-lgpl.sh,scripts commit 9acad4a,--enable-version3 --disable-debug; COPYING.LGPLv3; no --enable-gpl/--enable-nonfree in variant record,LGPLv3 not LGPL-2.1; defaults auto-detect not evidenced; per-dependency scripts.d files not enumerated
btbn_lgpl_shared_flags,https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/defaults-lgpl-shared.sh,scripts commit 9acad4a,adds --enable-shared --disable-static on top of defaults-lgpl.sh,same gaps as defaults-lgpl.sh
btbn_package_layout,https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/windows-install-shared.sh,scripts commit 9acad4a,package installs bin exe+dll; lib .lib+.def+.dll.a + rewritten pkgconfig; include; doc from share/doc/ffmpeg/*; presets,intended inventory only; archive contents uninspected; MSVC consumption/generation of the import libs unverified
btbn_toolchain,https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/images/base-win64/Dockerfile,scripts commit 9acad4a,MinGW-w64 GCC cross toolchain x86_64-w64-mingw32; target-os=mingw32; DLLTOOL/GENDEF; Rust target x86_64-pc-windows-gnu,toolchain label alone proves neither absence nor incompatibility of MSVC-consumable import libs; MSVC link.exe compatibility unverified
btbn_checksums,https://github.com/BtbN/FFmpeg-Builds/releases/expanded_assets/autobuild-2026-10-05-13-07,autobuild-2026-10-05-13-07,checksums.sha256 asset plus per-archive SHA-256 for every dated asset (archive-level only),per-file SHA-256 not established; archive contents uninspected so per-file records inside the package are an acceptance gap
btbn_source_distribution,https://github.com/BtbN/FFmpeg-Builds/releases/expanded_assets/autobuild-2026-10-05-13-07,autobuild-2026-10-05-13-07,no FFmpeg source archive among the dated release assets; generic Source code zip/tar.gz assets dated 2026-10-03 are the MIT build-scripts repo,archive interior and other publisher distribution channels uninspected; matching source/configure bundle (checklist items 3/4/6/8) not established - acceptance gap; no compliance conclusion
ffmpeg_next_crate,https://crates.io/api/v1/crates/ffmpeg-next,9.0.0,ffmpeg-next 9.0.0 is the registry max_stable_version (API re-verified in the correction session 2026-10-05),compatibility with the FFmpeg 9.0.2 artifact unverified
```

## 9. SP-02 native test matrix (artifact audit → mandatory Windows checks)

Mapping this audit to the [ROADMAP SP-02](../ROADMAP.md#phase-0--prove-the-boundaries)
mandatory checks. All runtime rows are **UNVERIFIED pending the actual
Windows suite**; none was attempted here (no binaries, no media benchmarks).

| ID | ROADMAP SP-02 mandatory check | Evidence status from this audit | Remaining native Windows action |
|---|---|---|---|
| M1 | Coherent LGPL artifact without gpl/nonfree build flags | Source + variant records verified (§3, §5); candidate binary flags unverified | Build (or candidate) run on Windows: `-version`/`-buildconf` + license manifest check |
| M2 | Per-file license/source/hash records; startup ABI check | Release records do not establish per-file records or source correspondence; archive contents uninspected (§5 gaps); NO-GO pending evidence (§6) | Own CI build + manifest; startup ABI check (validator is a separate task) — or completing and auditing the candidate's records, pending Windows verification |
| M3 | Barcode frame N H.264 + HEVC Main10 decodes exactly (software and d3d11va) | UNVERIFIED | Native suite with synthetic barcode fixtures |
| M4 | NVENC/QSV tested at 1080p/4K; AMF fails accurately on reference laptop | UNVERIFIED (hardware) | Native hardware matrix run |
| M5 | GPU-less `h264_mf -hw_encoding 0` exports 1080p30 and 2160p30 with correct frames/PTS/tags/AAC | UNVERIFIED; encoders + `hw_encoding` default 0 verified at `n9.0.2` (§3); N editions unverified (mfplat dynamic load noted in source) | GPU-less Win11 VM suite; N-edition/Media Feature Pack detection run |
| M6 | Aggregate SSIM ≥ 0.97 at preset bitrates locked beforehand; no gross banding; speed recorded | UNVERIFIED; bitrates proposed and locked in §10 | Run quality gates after M5 |
| M7 | HEVC/Main10 unavailability UX correct | UNVERIFIED | Product-side UX test |
| M8 | Measure OpenH264 and DNxHR; audit DNxHR licensing | NOT STARTED here (out of this audit's scope) | Separate follow-up within SP-02 |
| M9 | Optional `gpl` profile (x264/x265) build; record x265 speed/quality | Separate profile per ADR 0043; never part of default | Build/audit separately |

## 10. Proposed (unmeasured) preset bitrates

These are **proposed and unmeasured proposals**. Any actual preset lock requires
an approved measured configuration beforehand. All quality gates are UNVERIFIED pending
the native suite.

| Preset (VIDEO_ENGINE C12) | Route | Proposed bitrate |
|---|---|---|
| YouTube 1080p | `h264_mf -hw_encoding 0` + AAC | 12 Mb/s |
| YouTube 4K (GPU-less test) | `h264_mf -hw_encoding 0` + AAC | 45 Mb/s |
| Social 9:16 (1080×1920, ≤60 fps route-tested) | `h264_mf -hw_encoding 0` + AAC | 10 Mb/s |
| High Quality Archive | validated HEVC Main10 only | 30 Mb/s (validated hardware routes only) |

## 11. Sources inspected (official only; all 2026-10-05)

Original audit window (20:00–20:08 UTC). The master-URL rows are
mutable-head fetches: current-survey observations, superseded for
dated-build claims by the commit-qualified records below.

| Source | Status |
|---|---|
| https://ffmpeg.org/download.html | fetched OK |
| https://ffmpeg.org/legal.html | fetched OK |
| https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.2/libavcodec/mfenc.c | fetched OK |
| https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.2/libavcodec/aacenc.c | fetched OK |
| https://www.gyan.dev/ffmpeg/builds/ | fetched OK |
| https://github.com/BtbN/FFmpeg-Builds | fetched OK (mutable head) |
| https://github.com/BtbN/FFmpeg-Builds/releases | fetched OK (mutable head) |
| https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-10-05-13-07 | fetched OK (pinned build + checksums link) |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/master/variants/defaults-lgpl.sh | fetched OK (mutable head) |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/master/variants/defaults-lgpl-shared.sh | fetched OK (mutable head) |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/master/variants/windows-install-shared.sh | fetched OK (mutable head) |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/master/images/base-win64/Dockerfile | fetched OK (mutable head) |
| https://github.com/BtbN/FFmpeg-Builds/wiki | fetched OK (no linking docs; mutable head) |
| https://trac.ffmpeg.org/wiki/CompilationGuide/MSVC | **blocked** (Anubis anti-bot) |
| https://crates.io/api/v1/crates/ffmpeg-next | fetched OK (registry API) |

Correction re-verification window (~20:40–20:50 UTC):

| Source | Status |
|---|---|
| https://ffmpeg.org/platform.html | fetched OK (§4.2/§4.2.1 MSVC build/linking) |
| https://ffmpeg.org/legal.html | fetched OK (re-verified; checklist wording) |
| https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.2/configure | fetched OK (mingw32 shared import-library branch) |
| https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-10-05-13-07 | fetched OK (scripts commit 9acad4a shown; dated asset list) |
| https://github.com/BtbN/FFmpeg-Builds/releases/expanded_assets/autobuild-2026-10-05-13-07 | fetched OK (asset inventory: checksums.sha256; per-archive SHA-256; source assets) |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/README.md | fetched OK (variant catalogue; retention; Windows minimum statement) |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/defaults-lgpl.sh | fetched OK |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/defaults-lgpl-shared.sh | fetched OK |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/variants/windows-install-shared.sh | fetched OK |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/.github/workflows/build.yml | fetched OK |
| https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/images/base-win64/Dockerfile | fetched OK |
| https://crates.io/api/v1/crates/ffmpeg-next | fetched OK (`max_stable_version` 9.0.0) |

## 12. Limitations

- No binaries, archives, or checksum files were fetched: no artifact
  SHA-256, ABI, or runtime capability is claimed anywhere; raw per-file hash
  fields are unknown beyond the publisher-supplied archive-level hashes in
  §5.
- Windows 11 x64 behavior, N editions, hardware routes, `h264_mf`
  software-export quality (SSIM ≥ 0.97), and 1080p30/2160p30 exports are
  UNVERIFIED pending the actual Windows suite; no media benchmark was run.
- MSVC import-library consumption/generation for any concrete artifact —
  the shipped MinGW-cross `.lib` files, or matching libraries derived from
  the same pinned build's `.def` exports — is UNVERIFIED. The official
  procedure documentation (platform.html §4.2/§4.2.1) and the pinned
  `configure` mingw branch are procedure evidence only, not a pass. The
  trac wiki remains blocked, but that no longer leaves the procedure
  without accessible primary records.
- Archive/package interior and non-release distribution channels were not
  inspected; per-file license/hash records and a matching source/configure
  bundle are acceptance gaps, not proven absence. No publisher compliance
  violation or legal conclusion is made or implied; the official checklist
  is one compliance approach.
- The BtbN per-dependency package files (`scripts.d/`) at the pinned
  scripts commit were not enumerated; the dependency/configure chain is
  pinned at variant/toolchain level and explicitly incomplete at
  per-dependency level.
- Publisher survey was bounded by the official FFmpeg download-page link
  set and timeboxed; other third-party distributors were not surveyed.
- This report is engineering evidence, not legal advice; codec patent
  obligations are separate from open-source licensing (ADR 0043).
