# AeroDirector A0 Day-1 checks

Date: 2026-10-07. Windows 11 x64 + WSL2; NVIDIA GeForce RTX 5060 Laptop.
All 8 requested Mini 3 files probed with Windows FFprobe from FFmpeg 9.0.1.
No owner paths, GPS, serials, hashes, sizes, or timestamps are recorded here.
All have video H.264 High level 5.1, `yuv420p`, 3840x2160,
`r_frame_rate=30000/1001`, `avg_frame_rate=30000/1001`,
`time_base=1/30000`, BT.709 limited range, no rotation, and no audio stream.
Other streams: a DJI private data track and a `mov_text` subtitle track.
Durations/frames are ffprobe values. Labels A–F are June clips; G–H May.

| Clip | Frames | Duration (s) | Sidecar |
|---|---:|---:|---|
| A | 2432 | 81.147733 | none |
| B | 1393 | 46.479767 | none |
| C | 3423 | 114.214100 | none |
| D | 1608 | 53.653600 | none |
| E | 1426 | 47.580867 | none |
| F | 2262 | 75.475400 | none |
| G | 7174 | 239.372467 | none |
| H | 1359 | 45.345300 | none |

No `.SRT` or `.LRF` sidecars found. No 2.7K60 or 1080p60 clip exists;
owner must supply one for those profile checks. No convenient built aero-dji
summary CLI/test hook was found; no tooling was added for it.

## MLT development runtime

Installed outside the repo at `C:\dev\tools\mlt-dev\extracted\Shotcut`.
Official upstream asset: [Shotcut 26.8.1 Windows portable ZIP](https://github.com/mltframework/shotcut/releases/download/v26.8.1/shotcut-win64-26.8.1.zip).
SHA-256: `b0148856de01b39add4bf4d6a813bfbc554b4663b65e3ca25cb2589f47555a6a`.
`melt.exe -version`: MLT 7.41.0. Framework core is LGPL-2.1; the `melt`
command-line app is GPL-2 (upstream [license policy](https://github.com/mltframework/mlt_web/blob/master/CopyrightPolicy.md)).
Shipped `COPYING.txt` is GPLv3 (Shotcut); `LICENSE` is Apache-2.0.
Bundled FFmpeg is n8.1.2-34-g9b6c8969e0 (MSYS2 GCC 16.1.0), build config
includes `--enable-gpl --enable-libx264 --enable-libx265`; the shipped
`libx264-165.dll` confirms x264. Shotcut’s credits list FFmpeg under GPLv3.
This complete Shotcut bundle is DEV-ONLY and must not be redistributed.

**MLT GO for local runtime / NO-GO for render path today.** `melt.exe` starts
and loads `avformat`; the hand-authored two-producer XML was accepted, but the
MP4 output did not finalize into a probeable file. The repeated decoding of
DJI metadata/subtitle streams and DLL/plugin setup make this package a weak
first integration target. Use the FFmpeg fallback for A0 now; revisit direct
MLT subprocess after packaging/runtime isolation is addressed.

## Fallback render and 4K30 encoder checks

FFmpeg 9.0.1 fallback cut: A frames 30–119 then B frames 60–149 (90 each),
concat filter, H.264. 960x540 output: 180 frames, `30000/1001`, 6.006 s.
4K output with the same cut list: 3840x2160, 180 frames, `30000/1001`,
6.006 s; encode completed. These durations and frame counts match the cuts.

10 s sample encodes use clip A at 3840x2160 and `30000/1001` (300 frames).
Results from Windows FFmpeg 9.0.1:

| Encoder | Result | Speed / output |
|---|---|---|
| `h264_nvenc` | GO | 92 fps; 300 frames; 2,344,811 bytes |
| `h264_mf` default hardware | GO | 51 fps; 300 frames; 13,686,628 bytes |
| `h264_mf -hw_encoding 0` | GO | 43 fps; 300 frames; 13,686,628 bytes |
| `h264_qsv` | GO | 52 fps; 300 frames; 78,303,333 bytes |
| `h264_amf` | NO-GO | AMF runtime `amfrt64.dll` unavailable |
| `libopenh264` | NO-GO | encoder not present in Gyan build |
| `libx264` | GO, dev-only | 3.9 fps; 300 frames; 83,865,099 bytes; GPL reference |

Media Foundation needs no `-preset medium` option; that option caused the
initial probe to fail. QSV is available and succeeded despite being expected
to fail. Prefer encoder order: NVENC, Media Foundation hardware, QSV, then
libx264 for dev reference. FFmpeg 9.0.1 was the Windows Gyan full GPL build.

**Verdicts:** Mini 3 baseline probe GO; 60 fps profile coverage NO-GO pending
owner sample; FFmpeg fallback GO; MLT local install GO / production render
NO-GO; 4K30 NVENC/Media Foundation/QSV/libx264 GO, AMF and OpenH264 NO-GO.

## Follow-up: MLT render blocker (2026-10-07)

**What went wrong.** The first `melt` render was never finalized. The output had no `moov` atom
(ffprobe: `moov atom not found`). In default real-time mode the render reached frame 179 of 180
and then stalled.

The repeated `All samples in data stream ... have zero duration, stream set to be discarded`
warning comes from the DJI data track. It is not fatal: it also appears on successful renders.

**The fix:** render offline (`real_time=-1`) with an explicit frame rate, as below.

```bat
melt.exe timeline.mlt -consumer avformat:out.mp4 vcodec=libx264 crf=28 ^
  width=960 height=540 f=mp4 real_time=-1 frame_rate_num=30000 frame_rate_den=1001
```

The MLT profile was 960x540 progressive at `30000/1001`. The XML had two `avformat` producers and
a playlist taking 90 frames from each clip.

**Results:**

| Source | Encoder | Frames | Rate | Duration | Output |
|---|---|---:|---|---|---|
| Real two-clip cut | libx264 | 180 | `30000/1001` | 6.006 s | finalized MP4 |
| Synthetic lavfi | libx264 | 90 | `30000/1001` | — | finalized MP4 |
| Synthetic lavfi | `h264_nvenc` | 90 | `30000/1001` | — | finalized MP4 |

**Revised verdict:**

- **MLT subprocess rendering:** GO for local development, with offline mode and an explicit frame
  rate.
- **A0:** keeps the FFmpeg adapter behind RenderGraph.
- **MLT later:** it may be added as a second adapter in milestone B, if dissolves, music gain/fades
  or the creative look are simpler there.
- **Runtime:** the Shotcut bundle stays DEV-ONLY; redistribution is a milestone R item.
