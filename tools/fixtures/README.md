# AeroDirector Synthetic Test-Video Fixture Generator & Verifier

Synthetic video fixture generator and independent verification oracle supporting Phase 0 spikes (**SP-02**, **SP-03**, **SP-05**, **SP-06**, **SP-07**) and downstream NLE acceptance tests.

Project license: **Apache-2.0**. Pure Python 3 standard library only (no pip dependencies).
Note: `libx264` and `libx265` are used as dev-only GPL encoders for fixture generation only (ADR 0043) and are never part of the app artifact.

---

## 1. Overview

Each synthetic video frame carries two visual indicators and sample-accurate audio markers:
1. **Machine-Readable 32-bit Barcode**: Rendered across the top 32 rows as 32 black/white blocks:
   - **Bits 31..28 (4 bits)**: Magic / sync nibble (`0b1010` = `0xA` = 10). Verifies polarity and guards against all-black or all-white frames.
   - **Bits 27..20 (8 bits)**: Clip ID (`0..255`).
   - **Bits 19..4  (16 bits)**: Frame Index (`0..65535`).
   - **Bits 3..0   (4 bits)**: Checksum nibble: `(10 + c_hi + c_lo + f_n3 + f_n2 + f_n1 + f_n0) % 16`. Mathematically guarantees detection of 100% of single-bit errors across all 32 bits.
2. **Burned-in Frame Counter**: Human-readable text centered near the bottom (`FRAME <N> | CLIP <ID> (<NAME>)`) using standard system fonts (`arial.ttf` or `consola.ttf`).
3. **Sample-Accurate Audio Clicks**: 1000 Hz cosine burst windowed over 10 ms centred on authored click samples (click times must land on a whole sample; integer/`Fraction` math only). When decoded, peak amplitude occurs within $\pm 1$ sample of the expected position, even through lossy AAC compression.
4. **Independent Verification Oracle**: `verify_fixture.py` decodes raw 8-bit grayscale frames and raw PCM audio, parses barcodes independently, verifies exact frame order (no duplicates, no skips), checks click sample positions, and validates metadata and SHA-256 against `manifest.json`.

---

## 2. Environment & Prerequisites

- **Python**: Python 3.11+ (tested on Python 3.14 under WSL2 Ubuntu). Python standard library only.
- **FFmpeg & FFprobe**: FFmpeg 9.0.1+ and FFprobe on Windows (or native Linux PATH).
- **WSL Interop**:
  - Arguments are always passed as argv lists (`subprocess.run(["cmd", ...])`, never `shell=True`).
  - Path conversion between WSL and Windows is isolated strictly inside `to_windows_path()` in `ffmpeg_utils.py` (the single place executing `wslpath -w`).
  - Automatic encoder fallback: probes for hardware acceleration (`hevc_nvenc`, `hevc_qsv`), software (`libx265`), or records the HEVC fixtures as `unverified` (with reason) in `manifest.json` and lists them in the summary if no 10-bit HEVC encoder is present. They are never silently skipped.
- **Output Destination**:
  - Defaults to `%LOCALAPPDATA%\AeroDirector\fixtures` (`C:\Users\<user>\AppData\Local\AeroDirector\fixtures`).
  - Enforces strict policy: output directories are verified to **never be inside the git repository** and **never located under Nextcloud**.

---

## 3. Fixture Matrix

Defined declaratively in [`fixtures.json`](fixtures.json):

| Fixture Filename | Codec | Pixel Format | Resolution | Rational FPS | GOP | Audio Format | Clicks (Sample Positions) |
|---|---|---|---|---|---|---|---|
| `h264_1080p_23976fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 24000/1001 (23.976) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_25fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 25/1 (25.0) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_2997fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 30000/1001 (29.97) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_50fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 50/1 (50.0) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_5994fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 60000/1001 (59.94) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_60fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 60/1 (60.0) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_120fps_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 120/1 (120.0) | g=60, bf=2 | 48 kHz stereo AAC | 48000 |
| `hevc_1080p_2997fps_48k_stereo.mp4` | HEVC (auto-detected) | yuv420p10le (10-bit Main10) | 1920x1080 | 30000/1001 (29.97) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `hevc_1080p_5994fps_48k_stereo.mp4` | HEVC (auto-detected) | yuv420p10le (10-bit Main10) | 1920x1080 | 60000/1001 (59.94) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_25fps_44k_mono.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 25/1 (25.0) | g=60, bf=2 | 44.1 kHz mono AAC | 44100, 88200 |
| `h264_1080p_60fps_96k_51.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 60/1 (60.0) | g=60, bf=2 | 96 kHz 5.1 surround AAC | 96000, 192000 |
| `h264_1080p_vfr_48k_stereo.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | VFR (nominal 60) | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_30fps_yuv422p10le.mp4` | H.264 (auto-detected) | yuv422p10le (4:2:2 10-bit) | 1920x1080 | 30/1 | g=60, bf=2 | 48 kHz stereo AAC | 48000, 96000 |
| `h264_1080p_30fps_aac_priming.mp4` | H.264 (`libx264`) | yuv420p (8-bit) | 1920x1080 | 30/1 | g=60, bf=2 | 48 kHz stereo AAC (initial_padding 1024 asserted) | 0, 48000 |
| `h264_1080p_30fps_edit_list.mp4` | — | — | — | 30/1 | — | — | recorded as `unverified` (authoring an MP4 edit list is not implemented) |

---

## 4. Usage

### From WSL2

Generate all fixtures into default `%LOCALAPPDATA%\AeroDirector\fixtures`:
```bash
python3 tools/fixtures/gen_fixtures.py
```

Generate only HEVC clips:
```bash
python3 tools/fixtures/gen_fixtures.py -f hevc
```

Generate to a custom directory:
```bash
python3 tools/fixtures/gen_fixtures.py -o /mnt/c/Users/<user>/AppData/Local/AeroDirector/custom_fixtures
```

Verify all fixtures against `manifest.json`:
```bash
python3 tools/fixtures/verify_fixture.py /mnt/c/Users/<user>/AppData/Local/AeroDirector/fixtures
```

Verify a single fixture file:
```bash
python3 tools/fixtures/verify_fixture.py /mnt/c/Users/<user>/AppData/Local/AeroDirector/fixtures/h264_1080p_60fps_48k_stereo.mp4
```

### From Windows (PowerShell / Command Prompt)

```powershell
# Generation
python tools\fixtures\gen_fixtures.py

# Verification
python tools\fixtures\verify_fixture.py $env:LOCALAPPDATA\AeroDirector\fixtures
```

---

## 5. How to Add a New Fixture

1. Open [`tools/fixtures/fixtures.json`](fixtures.json).
2. Append a new object to the `"fixtures"` array:
```json
{
  "name": "h264_720p_30fps_48k_stereo.mp4",
  "clip_id": 16,
  "codec": "h264",
  "pix_fmt": "yuv420p",
  "width": 1280,
  "height": 720,
  "fps": "30",
  "duration": 3.0,
  "frame_count": 90,
  "gop_size": 60,
  "b_frames": 2,
  "vfr": false,
  "audio": {
    "codec": "aac",
    "sample_rate": 48000,
    "channels": 2,
    "channel_layout": "stereo",
    "click_times": [1.0, 2.0]
  },
  "description": "720p proxy test clip"
}
```
3. Run `python3 tools/fixtures/gen_fixtures.py -f h264_720p_30fps` to generate the new fixture.
4. Run `python3 tools/fixtures/verify_fixture.py /mnt/c/Users/<user>/AppData/Local/AeroDirector/fixtures/h264_720p_30fps_48k_stereo.mp4` to confirm verification.

---

## 6. Using `verify_fixture.py` as an Export Oracle

In Phase 1 and subsequent spikes (e.g. SP-03, SP-05, V0 trim/split exports), `verify_fixture.py` serves as an independent oracle to certify that an NLE render or export preserves exact frame sequence without dropped or duplicated frames:

```bash
# Verify exported video against original fixture specification (ignoring file SHA):
python3 tools/fixtures/verify_fixture.py /path/to/exported_clip.mp4 \
    --manifest /path/to/manifest.json \
    --fixture-name h264_1080p_25fps_48k_stereo.mp4 \
    --skip-sha
```

If an export drops even a single frame, the oracle immediately reports:
```
Verifying exported_clip.mp4... FAIL (0.94s)
   [ERROR] Frame #10: sequence error! Expected index 10, got 11
   [ERROR] Frame count mismatch: decoded 74 frames, manifest specifies 75
```

---

## 7. Running Tests

Unit tests (`tests/test_barcode.py`, `tests/test_validation.py`) are pure Python and need no FFmpeg. Integration tests (`tests/test_integration.py`) require FFmpeg, write only into a fresh `tempfile` directory and are skipped when FFmpeg is absent.

```bash
python3 -m unittest discover tools/fixtures
```

## Licensing

AeroDirector uses `libx264` and `libx265` as development-only encoders for generating synthetic test fixtures. These encoders are licensed under the GPL. They are used **only** during development for fixture generation (per ADR 0043) and are **never** linked into, distributed with, or shipped as part of the default `lgpl` app artifact.
