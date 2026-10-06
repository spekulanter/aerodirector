# SP-02 pinned BtbN archive: re-measured observations addendum

Status: preparation evidence only. **Shipping remains NO-GO.** This addendum
records only what was re-measured on 2026-10-07 directly from the SP-02
off-repository evidence cache, against the bytes pinned by the
[SP-02 pinned archive report](SP-02-pinned-archive-report.md). It adopts
nothing, changes no packaging or profile decision, and closes none of the
report's open qualification gates. It does not restate the report.

Candidate (unchanged): `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip`
from the BtbN/FFmpeg-Builds release `autobuild-2026-10-05-13-07`, archive
SHA-256 `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933`.

References:

- [SP-02 pinned archive report](SP-02-pinned-archive-report.md)
- [sanitized per-file hash ledger](SP-02-btbn-20261005-sha256.txt)

## 0. Cache re-verification (gate on every claim below)

| Check | Command | Result |
|:--|:--|:--|
| Downloaded archive | `sha256sum <cache>/dl/ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` | `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` — equals the pinned digest |
| Extracted tree (224 files) | project ledger to `sha256  path`, then `sha256sum -c` | 224 × `OK`, exit 0 |
| `zip_listing.tsv` | `sha256sum <cache>/zip_listing.tsv` | `a3ff5468114218ecc802ed65f62a6b15237957307c5a632f214503222f560e37` |

Every measurement below was taken from that verified extraction. `<cache>` is
the SP-02 off-repository evidence cache; its location is not recorded here.

## 1. `zip_listing.tsv` — identity and content

Observation:

- SHA-256: `a3ff5468114218ecc802ed65f62a6b15237957307c5a632f214503222f560e37`.
- It is a derived, headerless, tab-separated listing of the archive: 238 rows =
  14 directories + 224 files, in four columns:
  1. archive-relative path, rooted at
     `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0/`;
  2. uncompressed size in bytes;
  3. directory flag, `True` / `False`;
  4. zip external-attribute value: `16384` on the 14 directory rows and
     `32768` on the 224 file rows.
- It is not an archive member and carries no URLs, download secrets or local
  paths.

INFERENCE (the producing tool is not recorded in the cache): the four columns
and the `True` / `False` directory flag are consistent with a Python
`zipfile`-style listing.

## 2. PE import tables of the shipped EXE/DLL files

Tool: GNU objdump 2.46, run in WSL Linux. Per-file command:

```text
objdump -p <file> | grep -i 'DLL Name:' | sort -u
```

The Delay Import Directory is zeroed and no file has a delay import table, so
every entry below is a normal import.

Observation: all ten files import the Universal CRT as `api-ms-win-crt-*.dll`
API-set names; **no file imports `msvcrt.dll`** (checked per file). No
third-party DLL name (e.g. a codec vendor DLL) appears; system imports are the
Windows platform DLLs listed below.

| File | `api-ms-win-crt-*` count | FFmpeg DLLs imported | Non-CRT, non-FFmpeg DLLs imported |
|:--|--:|:--|:--|
| `avutil-61.dll` | 12 | — | `ADVAPI32.dll`, `CFGMGR32.dll`, `KERNEL32.dll`, `USER32.dll`, `bcrypt.dll`, `ole32.dll` |
| `swresample-7.dll` | 12 | `avutil-61.dll` | `KERNEL32.dll` |
| `swscale-10.dll` | 9 | `avutil-61.dll` | `KERNEL32.dll` |
| `avcodec-63.dll` | 15 | `avutil-61.dll`, `swresample-7.dll` | `ADVAPI32.dll`, `DNSAPI.dll`, `DWrite.dll`, `GDI32.dll`, `IPHLPAPI.DLL`, `KERNEL32.dll`, `MSIMG32.dll`, `RPCRT4.dll`, `SHELL32.dll`, `SHLWAPI.dll`, `USER32.dll`, `USERENV.dll`, `USP10.dll`, `WS2_32.dll`, `api-ms-win-core-synch-l1-2-0.dll`, `bcrypt.dll`, `bcryptprimitives.dll`, `d2d1.dll`, `kernel32.dll`, `ntdll.dll`, `ole32.dll`, `ws2_32.dll` |
| `avfilter-12.dll` | 13 | `avcodec-63.dll`, `avformat-63.dll`, `avutil-61.dll`, `swresample-7.dll`, `swscale-10.dll` | `ADVAPI32.dll`, `CFGMGR32.dll`, `GDI32.dll`, `IPHLPAPI.DLL`, `KERNEL32.dll`, `RPCRT4.dll`, `SHLWAPI.dll`, `USER32.dll`, `USP10.dll`, `WS2_32.dll`, `bcrypt.dll`, `ole32.dll` |
| `avformat-63.dll` | 12 | `avcodec-63.dll`, `avutil-61.dll` | `ADVAPI32.dll`, `CRYPT32.dll`, `GDI32.dll`, `IPHLPAPI.DLL`, `KERNEL32.dll`, `RPCRT4.dll`, `SHELL32.dll`, `Secur32.dll`, `USER32.dll`, `USP10.dll`, `WS2_32.dll`, `bcrypt.dll`, `kernel32.dll`, `ncrypt.dll` |
| `avdevice-63.dll` | 12 | `avcodec-63.dll`, `avfilter-12.dll`, `avformat-63.dll`, `avutil-61.dll` | `AVICAP32.dll`, `AVRT.dll`, `GDI32.dll`, `KERNEL32.dll`, `OLEAUT32.dll`, `SHELL32.dll`, `SHLWAPI.dll`, `USER32.dll`, `WINMM.dll`, `ole32.dll` |
| `ffmpeg.exe` | 13 | all seven `av*`/`sw*` DLLs | `KERNEL32.dll`, `SHELL32.dll` |
| `ffprobe.exe` | 12 | all seven `av*`/`sw*` DLLs | `KERNEL32.dll`, `SHELL32.dll` |
| `ffplay.exe` | 12 | all seven `av*`/`sw*` DLLs | `ADVAPI32.dll`, `GDI32.dll`, `IMM32.dll`, `KERNEL32.dll`, `OLEAUT32.dll`, `SETUPAPI.dll`, `SHELL32.dll`, `SHLWAPI.dll`, `USER32.dll`, `VERSION.dll`, `WINMM.dll`, `ole32.dll` |

Observations on the specific names called out for this task:

- `d2d1.dll` and `DWrite.dll` appear only in `avcodec-63.dll`.
- `USP10.dll` appears in `avcodec-63.dll`, `avformat-63.dll` and
  `avfilter-12.dll`.
- `WS2_32.dll` (and the same name in lower case) appears in `avcodec-63.dll`,
  `avformat-63.dll` and `avfilter-12.dll`.
- `bcrypt.dll` appears in `avutil-61.dll`, `avcodec-63.dll`, `avformat-63.dll`
  and `avfilter-12.dll`; `ncrypt.dll` appears in `avformat-63.dll`.
- Some platform DLLs are imported under two spellings (e.g. `KERNEL32.dll` and
  `kernel32.dll`, `WS2_32.dll` and `ws2_32.dll`) as separate descriptors.

These are load-time name references only. They say nothing about which external
libraries are statically compiled into the binaries, under what terms, or about
runtime behaviour.

## 3. Import library structure (`lib/*.lib`, `lib/*.dll.a`)

Tools: GNU `ar` 2.46 (`ar t`), `file`, `xxd`.

| Library | `.lib` members | `.lib` first member | `.dll.a` members | `.dll.a` first member |
|:--|--:|:--|--:|:--|
| avutil | 637 | `libavutil_avutil_lib_t.o` | 637 | `avutil_61_dll_d000636.o` |
| avcodec | 176 | `libavcodec_avcodec_lib_t.o` | 181 | `avcodec_63_dll_d000180.o` |
| avdevice | 17 | `libavdevice_avdevice_lib_t.o` | 17 | `avdevice_63_dll_d000016.o` |
| avfilter | 69 | `libavfilter_avfilter_lib_t.o` | 69 | `avfilter_12_dll_d000068.o` |
| avformat | 158 | `libavformat_avformat_lib_t.o` | 190 | `avformat_63_dll_d000189.o` |
| swresample | 25 | `libswresample_swresample_lib_t.o` | 25 | `swresample_7_dll_d000024.o` |
| swscale | 42 | `libswscale_swscale_lib_t.o` | 42 | `swscale_10_dll_d000041.o` |

Observed structure:

- Both `.lib` and `.dll.a` begin with `!<arch>\n` and are reported by `file` as
  `current ar archive`.
- In both, the first member is named `/` (archive symbol table) and the second
  member is named `//` (long-names table).
- Members are x86-64 COFF objects (`.o`; `file` on extracted members reports
  `x86-64 COFF object file`).
- `.lib` member names follow `lib<base>_<base>_lib_t.o`,
  `lib<base>_<base>_lib_h.o`, `lib<base>_<base>_lib_s<NNNNNN>.o`.
- `.dll.a` member names follow `<base>_<major>_dll_d<NNNNNN>.o`.
- Matching `lib/*.def` files are present alongside both forms.

INFERENCE (labelled): the member-name patterns and `.o` suffixes above, the
presence of the `.def` inputs, and the configure flags
`--cross-prefix=x86_64-w64-mingw32-` / `--ar=x86_64-w64-mingw32-gcc-ar` in
section 4 are consistent with MinGW-w64 `dlltool`-style GNU import libraries
built with the recorded `x86_64-w64-mingw32-` cross prefix, rather than MSVC
`lib.exe` (whose members conventionally carry `.obj` suffixes and DLL-name-based
names). The evidence is the archive member naming and suffixes; no linker was
run and no MSVC compatibility was tested or is claimed.

## 4. Configure string: is `--toolchain=msvc` present?

Observation:

- The cached configure string (`<cache>/notes/configure_string.txt`, 1972 bytes
  including its trailing newline) contains **no `--toolchain` flag at all**.
  A case-insensitive search for `toolchain` in that file returned no match
  (exit 1).
- The same file contains these observed flags, quoted verbatim:

  ```text
  --cross-prefix=x86_64-w64-mingw32- --arch=x86_64 --target-os=mingw32
  --cc=x86_64-w64-mingw32-gcc --cxx=x86_64-w64-mingw32-g++
  --ar=x86_64-w64-mingw32-gcc-ar --ranlib=x86_64-w64-mingw32-gcc-ranlib
  --nm=x86_64-w64-mingw32-gcc-nm
  ```

- Source of the string: the cache note `configure_string.txt`. The
  [report](SP-02-pinned-archive-report.md) records the same string embedded at
  offset 2541440 of `bin/avutil-61.dll`; this addendum read only the note.

Observation: the flags declare a MinGW-w64 cross build (`--target-os=mingw32`,
`x86_64-w64-mingw32-` tools) and do not declare an MSVC toolchain. This is what
the recorded flags say; it is not a statement that the binaries are
MSVC-ABI-incompatible.

## 5. What this addendum does not establish

- Nothing here shows ABI compatibility, static linkage, license closure, or
  source correspondence; those remain open as in the report.
- Nothing here states that the release has, or lacks, a source asset.
- Named system DLLs in the import tables are load-time name references only;
  they do not show which external libraries are compiled into the binaries or
  under what terms.
- No binary was executed, linked, loaded or built against; no media was
  processed.
- **Shipping remains NO-GO.** No archive is adopted by this addendum.
