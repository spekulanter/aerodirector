# SP-02 slice 1: validated codec capability matrix

Status: slice 1 of SP-02. This is measured route evidence for **one machine
and one FFmpeg build**. It is not a passed SP-02. The LGPL artifact, 4K, the
SSIM gate, OpenH264/DNxHR and the `gpl` profile are still open (see
[Not verified](#not-verified)). It supersedes the rejected PR #8, whose matrix
was simulated.

Evidence, committed unchanged apart from sanitization:

- Report: [`SP-02-capabilities-20261005.json`](SP-02-capabilities-20261005.json)
  (schema `aerodirector.capability_report` v1, generated 2026-10-05 21:31:34 UTC).
- Raw process log: [`SP-02-capabilities-20261005.log`](SP-02-capabilities-20261005.log).
  It holds every argv, exit status, wall time and captured stdout/stderr
  (16 KiB per stream). User names, profile/temp/fixture/verifier paths and the
  PnP subsystem/instance part of device paths are replaced by placeholders.
  GPU names and PCI vendor:device IDs are kept.

Every number below comes from that report. Timings are wall-clock
milliseconds from one run. They include process start and device
initialization, so they are not throughput figures.

## Machine and tool

- Windows 11 laptop, NVIDIA GeForce RTX 5060 Laptop GPU (`10de:2d59`, DXGI
  adapter 1) and Intel UHD Graphics (`8086:a788`, DXGI adapter 0). No AMD GPU.
- `ffmpeg version 9.0.1-full_build-www.gyan.dev` (WinGet), configured with
  `--enable-gpl --enable-version3`. This is a **measurement tool only**. It is not
  the shipping LGPL artifact, and the results do not transfer to that artifact
  without re-running.
- Listed hwaccels: amf, cuda, d3d11va, d3d12va, dxva2, opencl, qsv, vaapi,
  vulkan. All 8 route encoders are listed.

## Method

`crates/aero-media` (Apache-2.0, dependencies serde/serde_json/thiserror
only) runs FFmpeg as an external process through `ProcessRunner`. Calls use
argv arrays, never a shell. Each call has a timeout and is then killed, and
stdout/stderr capture is bounded. The `aero-capabilities` CLI runs natively
through `scripts/win.ps1 -Task capabilities`, which WSL calls through
`powershell.exe`.

1. **Inventory:** run `-version`, `-encoders` and `-hwaccels`. Being listed only
   makes a route a candidate.
2. **Encode routes:** encode lavfi `testsrc2` at 1280×720, 30/1 fps, 30 frames, to
   MP4 in a fresh temp directory created for the run. The encode uses `-n` and
   never `-y`, and the directory is removed afterwards. Each route requests its
   pixel format and profile explicitly: H.264 High (`h264_mf` takes numeric
   `-profile:v 100`), HEVC Main, or HEVC Main10 with `p010le`. The probe timeout is
   10 s, as in VIDEO_ENGINE.md.
3. **Output check, not the exit code:** ffprobe reads the file back with
   `-count_frames`, which decodes every frame. It checks codec, profile,
   pix_fmt, width, height and decoded frame count against the request. An exit
   code of 0 with mismatched output counts as `listed_but_failed/output_mismatch`.
4. **Decode routes:** decode an H.264 8-bit bitstream (from `h264_mf_sw`) and an
   HEVC Main10 bitstream (from `hevc_nvenc_main10`).
   - Software decode: produces reference `framemd5` hashes (as nv12 or p010le).
   - Each hwaccel: decodes with `-hwaccel X -hwaccel_output_format X` and runs
     `hwdownload,format=…` to download the frames.
   - `hwdownload` fails on software frames, so a silent software fallback cannot
     pass. Exploration confirmed this: without a hwaccel the same filter errors.
   - A route passes only if all 30 hashes (pts, size, md5) equal the software
     decode. That makes it a bit-exact check.
   - D3D11VA uses an explicit `-hwaccel_device` (DXGI adapter index), so the log
     names the GPU that was opened.
5. **States:**
   - `validated`;
   - `listed_but_failed{kind, reason}`, where kind is one of runtime_missing,
     device_unavailable, unsupported, timeout, tool_error or output_mismatch;
   - `not_listed`;
   - `unverified{reason}`.

   Anything not executed or not checkable is `unverified`, never a pass. Each
   result also carries a plain user-facing message, and raw FFmpeg text stays in
   `reason`.
6. **Fixtures (`--verify-fixtures <dir> --verifier <path>
   [--verifier-interpreter <exe>]`):** every validated H.264 8-bit and HEVC Main10
   route re-encodes the 1080p 29.97 fps barcode fixture. H.264 uses
   `h264_1080p_2997fps_48k_stereo.mp4` and HEVC uses
   `hevc_1080p_2997fps_48k_stereo.mp4`, 90 frames each, with audio copied. Each
   output is checked in three ways:
   - (a) the same ffprobe facts check;
   - (b) an independent check that the video PTS list and time base are
     identical to the source;
   - (c) the external fixture oracle `verify_fixture.py` from the
     synthetic-fixtures tooling (PR #4), run as
     `<file> -m manifest.json -e <fixture> --skip-sha` through a configurable
     interpreter (here a uv-managed native Windows CPython). The oracle checks
     the barcode index, clip ID, magic and checksum of every frame, the frame
     order and count, the pixel format and the audio clicks.

   The oracle path and interpreter are CLI arguments, never hardcoded.

Command used (WSL; `<localappdata>` and `<python>` were the local values):

```text
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\win.ps1 -Task capabilities \
  -FixturesDir '<localappdata>\AeroDirector\fixtures' \
  -Verifier 'C:\dev\aerodirector-wt\synthetic-fixtures\tools\fixtures\verify_fixture.py' \
  -VerifierInterpreter '<python>'
```

## Encode matrix (1280×720, 30 frames)

| Route | Encoder / options | Result | Observed profile · pix_fmt · frames | Encode ms | ffprobe ms |
|---|---|---|---|---|---|
| `h264_nvenc` | yuv420p, `-profile:v high` | **validated** | High · yuv420p · 30 | 2566 (first NVENC use) | 90 |
| `hevc_nvenc` | yuv420p, `main` | **validated** | Main · yuv420p · 30 | 360 | 120 |
| `hevc_nvenc_main10` | p010le, `main10` | **validated** | Main 10 · yuv420p10le · 30 | 338 | 131 |
| `h264_qsv` | nv12, `high` | **validated** | High · yuv420p · 30 | 496 | 100 |
| `hevc_qsv` | nv12, `main` | **validated** | Main · yuv420p · 30 | 600 | 106 |
| `hevc_qsv_main10` | p010le, `main10` | **validated** | Main 10 · yuv420p10le · 30 | 650 | 152 |
| `h264_amf` | nv12, `high` | listed_but_failed / runtime_missing | — | 51 | — |
| `hevc_amf` | nv12, `main` | listed_but_failed / runtime_missing | — | 48 | — |
| `h264_mf_hw` | nv12, `-hw_encoding 1 -profile:v 100` | **validated**; MFT `Intel® Quick Sync Video H.264 Encoder MFT` | High · yuv420p · 30 | 831 | 76 |
| `h264_mf_sw` | nv12, `-hw_encoding 0 -profile:v 100` | **validated**; MFT `H264 Encoder MFT` (Microsoft software) | High · yuv420p · 30 | 160 | 67 |
| `hevc_mf` | nv12, defaults | listed_but_failed / tool_error; MFT `HEVCVideoExtensionEncoder` | — | 100 | — |

Failure reasons as recorded:

- **AMF (both):** `DLL amfrt64.dll failed to open`, followed by `Failed to create
  hardware device context (AMF)`. This is consistent with having no AMD
  GPU/driver, and it is the expected "AMF accurately fails" outcome on the
  reference laptop.
- **`hevc_mf`:** `failed processing input: 80004005` (E_FAIL), followed by `Error
  submitting video frame to the encoder`. This is the Store HEVC Video
  Extension encoder MFT at 1280×720 nv12 with default options. The cause is not
  diagnosed. The route must be treated as unavailable here.
- **`h264_mf_hw`:** ended up on the Intel Quick Sync MFT. The NVIDIA H.264
  MFT was enumerated first, and the log shows `activate MFT 0` immediately
  followed by `activate MFT 1`. FFmpeg logged no reason for skipping MFT 0, so
  why NVIDIA's MF encoder was not used is not diagnosed.
- **NVENC and QSV encoders:** they did not log an adapter. NVENC can only be
  the RTX 5060. That QSV used the Intel UHD is an inference from the QSV
  decode logs, which name `8086:a788`.

## Decode matrix (30 frames, hashes compared with software)

| Route | H.264 8-bit (input `h264_mf_sw`) | ms | HEVC Main10 (input `hevc_nvenc_main10`) | ms |
|---|---|---|---|---|
| software (reference) | **validated**, 30 frames | 112 | **validated**, 30 frames | 211 |
| d3d11va adapter 0 — `8086:a788` Intel UHD | **validated**, bit-exact | 189 | **validated**, bit-exact | 252 |
| d3d11va adapter 1 — `10de:2d59` RTX 5060 Laptop | **validated**, bit-exact | 875 | **validated**, bit-exact | 953 |
| cuda (device not logged; NVIDIA) | **validated**, bit-exact | 231 | **validated**, bit-exact | 254 |
| qsv — `8086:a788` Intel UHD | **validated**, bit-exact | 358 | **validated**, bit-exact | 413 |

## 1080p barcode fixtures (90 frames, 29.97 fps)

| Route | Fixture | Facts (profile · pix_fmt · frames) | PTS + time base identical | Oracle | Encode ms |
|---|---|---|---|---|---|
| `h264_nvenc` | h264_1080p_2997fps | High · yuv420p · 90 | yes | PASS (exit 0) | 1102 |
| `h264_qsv` | h264_1080p_2997fps | High · yuv420p · 90 | yes | PASS (exit 0) | 731 |
| `h264_mf_hw` | h264_1080p_2997fps | High · yuv420p · 90 | yes | PASS (exit 0) | 1038 |
| `h264_mf_sw` | h264_1080p_2997fps | High · yuv420p · 90 | yes | PASS (exit 0) | 403 |
| `hevc_nvenc_main10` | hevc_1080p_2997fps | Main 10 · yuv420p10le · 90 | yes | PASS (exit 0) | 1107 |
| `hevc_qsv_main10` | hevc_1080p_2997fps | Main 10 · yuv420p10le · 90 | yes | PASS (exit 0) | 1409 |

8-bit HEVC routes are not run against fixtures, because the barcode fixtures
cover H.264 8-bit and HEVC Main10 only. Failed routes are skipped.

## Verified

On this laptop with this GPL measurement build, the following ran and were
checked:

- **Encodes at 1280×720:** NVENC H.264/HEVC/HEVC Main10, QSV H.264/HEVC/HEVC
  Main10, MF H.264 hardware (Intel MFT) and MF H.264 software
  (`-hw_encoding 0`) each produce the requested codec, profile and pix_fmt with
  every frame decodable.
- **Barcode exactness at 1080p:** every validated H.264 8-bit and HEVC Main10
  route produces barcode-exact, PTS-identical 1080p output.
- **Bit-exact hardware decode:** for H.264 8-bit and HEVC Main10, D3D11VA on
  both adapters, CUDA and QSV decode bit-exactly against FFmpeg's software
  decoder.
- **Correct failures:** AMF is listed but fails with a missing runtime, and
  `hevc_mf` is listed but fails.

## Not verified

These items remain open for SP-02:

- **LGPL shipping artifact:** none of this used it. The coherent LGPL artifact,
  per-file license/source/hash records and the ABI check are open. All routes
  must be re-run against that artifact.
- **4K:** no 2160p encode or decode was run. GPU-less `h264_mf -hw_encoding 0`
  2160p30 and the 1080p30 export VM test are open.
- **Software baseline in a GPU-less VM:** open. This laptop has GPUs, so
  `h264_mf_sw` passing here does not prove a GPU-less system.
- **Quality and bitrates:** the SSIM ≥0.97 gate, the banding review and the
  locked preset bitrate tables are open. No quality metric was measured.
- **OpenH264 and DNxHR:** measurement and licensing audit are open.
- **`gpl` profile (ADR 0043):** x264/x265 software export is open. The x264/x265
  entries in this GPL build were deliberately not probed.
- **Not run:** AAC muxing/tags (the fixture audio was stream-copied), color
  tags, export speed at preset settings, encode-session limits, D3D12VA, and
  the HEVC/Main10 unavailability UX.
- **Hardware coverage:** AMD hardware and other GPUs were not tested.
- **Process containment:** Job Object containment and Low-IL launch belong to
  `aero-platform` and SP-10. The runner kills only its direct child.
- **Route cache:** keyed by artifact hash + adapter LUID + driver; not
  implemented.
