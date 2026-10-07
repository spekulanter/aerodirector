# Phase 0 Research — DJI media, SkyCut, NLE architectures, local footage intelligence

*AeroDirector · research date 2026-10-05 · read-only research, no code written*
*Brief sections covered: §5 DJI support, §13 Color, §18 Music, §20 Footage analysis, §35 Telemetry, §47 External research*

**Evidence tags used throughout**

- **VERIFIED (source)**: confirmed against a primary source: a vendor spec page, a LICENSE file, upstream source code, or official docs. Fetched on 2026-10-05.
- **VERIFIED-community (source)**: confirmed against a reputable community/open-source source, not a vendor.
- **UNVERIFIED**: from secondary or forum sources, from memory, or inferred. **Must be checked against real sample clips in a Phase 0 spike.**

> **Biggest caveat:** no DJI sample clips were available in this environment, and ffprobe/exiftool were not installed, so nothing was confirmed empirically. Before Phase 1, gather a **sample corpus** (one clip per model × color mode × codec × SRT on/off) and run `ffprobe -show_streams -show_format`, `exiftool -ee -G3 -a -u`, and `telemetry-parser --dump` on it. The heuristics below should be checked against that corpus.

---

## 0. Executive summary (decisions this research supports)

1. **SkyCut has no license** (GitHub `license: null`, no LICENSE file). Code reuse is **not allowed**. Use it only as conceptual inspiration. Several of its concepts carry over well; its timeline model does not (seconds as floats, single track).
2. **DJI telemetry has two sources, and AeroDirector needs both**:
   - (a) the `.SRT` sidecar, written only when the user turns on "Video Subtitles/Captions". It has per-frame entries and at least 5 layout families.
   - (b) the embedded `djmd` (and `dbgi`) **protobuf timed-metadata track** inside the MP4. Its handler name is `DJI meta` (or `CAM meta`), and each model has its own `.proto` schema.
3. **Color-profile detection cannot rely on the VUI color tags** for D-Log M. Community reports say D-Log M is tagged BT.709/BT.709/BT.709. Use a layered detector, in order: SRT `color_md` → djmd `ColorMode` enum (DJI's own proto defines `COLOR_MODE_DLOG_M = 19` and `COLOR_MODE_HLG = 9`) → VUI tags (reliable for HLG: `arib-std-b67`/`bt2020`, UNVERIFIED per model) → image-statistics heuristic → user override.
4. **Don't bundle DJI LUTs.** DJI publishes a per-model "D-Log M to Rec.709 LUT" on its download center with no redistribution grant. Let the user import the `.cube`, with a guided "download from DJI" link per detected model. DJI has **never published the D-Log M curve or gamut** (the 2017 whitepaper covers only D-Log/D-Gamut).
5. **Timeline model:** use **integer rational time** (i64 ticks with a rational rate, like FFmpeg `AVRational`, Olive's `rational`, libopenshot's `Fraction`). Do not use floating seconds (SkyCut) or OTIO-style doubles internally. Make **OTIO the interchange format**: export/import `.otio` to reach Resolve/Premiere/Kdenlive. Keep an MLT-style **pull-based render graph**.
6. **Beat detection licensing is a minefield:** aubio is GPL-3, Essentia AGPL-3, madmom *models* CC BY-NC-SA, qm-dsp GPL-2, BTrack GPL-3, bliss-rs GPL-3. Permissive options:
   - **Beat This!** (MIT code *and* weights; ONNX export UNVERIFIED)
   - **librosa**-style DSP reimplemented in Rust (ISC reference)
   - `beat-detector` crate (MIT, realtime-oriented)

   Recommended: a Rust DSP baseline (onset envelope + tempo + DP beat tracker) now, with an optional Beat This! ONNX model later.
7. **Local vision stack on Windows without Python is feasible:** the `ort` crate (ONNX Runtime) with the DirectML EP, or WinML on Win11 24H2+ (DirectML is in "sustained engineering").
   - Models: **SigLIP 2** (Apache-2.0, ONNX exports exist) for semantic search, and **TransNetV2** (MIT, ONNX export needed) only where clips contain real cuts.
   - Classical CV covers the rest: PySceneDetect algorithms, blur/exposure, global optical flow.
   - **Telemetry often beats vision** for movement classes (rise/descend/orbit/top-down).
   - **Avoid MobileCLIP** (Apple AMLR research-only license).

---

## A. DJI media

### A.1 Container / codec / bit-depth / fps matrix (current consumer models)

All rows are **VERIFIED** from the official `dji.com/<model>/specs` pages (fetched 2026-10-05) unless marked otherwise.

| Model | Container | Codecs | Max res / fps | Max bitrate | Color modes → sampling |
|---|---|---|---|---|---|
| **Mini 4 Pro** ([specs](https://www.dji.com/mini-4-pro/specs)) | MP4 | H.264, H.265 | 4K@24–60, 100* (slo-mo); FHD@…100*/200* | 150 Mbps | Normal 8-bit 4:2:0 (H.264/H.265); HLG/D-Log M 10-bit 4:2:0 (H.265) |
| **Mini 5 Pro** ([specs](https://www.dji.com/mini-5-pro/specs)) | MP4 | H.264, H.265 | 4K@24–60, 120*; FHD@…120*/240* | 130 Mbps (4K/120 D-Log M) | Normal FHD 8-bit 4:2:0 (H.264); Normal FHD/4K 10-bit 4:2:0 (H.265); HLG/D-Log M 10-bit 4:2:0 (H.265) |
| **Air 3** ([specs](https://www.dji.com/air-3/specs)) | MP4 | H.264, H.265 | 4K@24–60, 100* (H.265 only); 2.7K vertical 1512×2688; FHD vertical | 150 Mbps | Normal 8-bit 4:2:0; HLG/D-Log M 10-bit 4:2:0 (H.265), both cameras |
| **Air 3S** ([specs](https://www.dji.com/air-3s/specs)) | MP4 | H.264, H.265 | 4K@24–60, 120; FHD@…240; 2.7K vertical | 130 Mbps | Normal FHD/2.7K 8-bit (H.264) or 10-bit (H.265); HLG/D-Log M FHD/2.7K 10-bit (H.264/H.265); **4K & slo-mo H.265 only** |
| **Mavic 3 Pro** ([specs](https://www.dji.com/mavic-3-pro/specs)) | MP4/MOV; MOV ProRes (Cine only) | H.264, H.265, ProRes 422 HQ/422/LT | 5.1K 5120×2700@24–50; DCI 4K@…120; FHD@…200 | 200 Mbps H.26x (Hasselblad), 160 Mbps (tele cams); ProRes HQ 3772 Mbps | Normal 8-bit 4:2:0 / ProRes 10-bit 4:2:2; **D-Log** 10-bit (H.264/H.265/ProRes); HLG/D-Log M 10-bit 4:2:0 (H.265) / 4:2:2 ProRes |
| **Mavic 4 Pro** ([specs](https://www.dji.com/mavic-4-pro/specs)) | MP4 | H.264 Standard, H.265 Standard, **H.264 ALL-I** (512 GB Creator Combo only) | 6K 6016×3384@24–60; DCI 4K/4K@…120; tele 100 fps; 2.7K vertical | H.264 ALL-I 1200 Mbps; H.265 180; H.264 90 | Normal: 10-bit 4:2:2 (ALL-I), 10-bit 4:2:0 (H.265), 8-bit 4:2:0 (H.264). HLG/D-Log M/**D-Log**: 10-bit 4:2:2 (ALL-I) or 10-bit 4:2:0 (H.265) |
| **Avata 2** ([specs](https://www.dji.com/avata-2/specs)) | MP4 | H.264, H.265 | 4K 4:3 3840×2880@30–60; 4K 16:9@…100; 2.7K/1080p@120 | 130 Mbps | Standard, D-Log M (bit depth not on spec page; 10-bit **UNVERIFIED**). Gyroflow supported when EIS off |
| **Neo** ([specs](https://www.dji.com/neo/specs)) | MP4 | not stated (H.264 UNVERIFIED) | 4K 4:3@30; 1080p@60; 1080×1920 vertical | 75 Mbps | Normal only |
| **Neo 2** ([newsshooter](https://www.newsshooter.com/2025/11/13/dji-neo-2/)) | MP4 | UNVERIFIED | 4K@60, 4K@100 slo-mo, 2.7K vertical | 80 Mbps | Normal only (VERIFIED-community) |
| **Lito X1** (Apr 2026, [specs](https://www.dji.com/lito-x1/specs)) | MP4 | H.264, H.265 | 4K@24–60, 100*; FHD@…200*; 2.7K vertical | 130 Mbps | Normal 8-bit (H.264) / 10-bit (H.265); D-Log M 10-bit 4:2:0 (H.265) |
| **Avata 360** (Apr 2026, [specs](https://www.dji.com/avata-360/specs)) | **OSV**/MP4 | H.265 | 360°: 8K 7680×3840@24–60; single-lens 4K@60, 2.7K@120 | 180 Mbps | Normal, D-Log M (bit depth not stated) |
| *Air 4* | — | — | **Not launched** as of Aug 2026 per [DroneXL tracker](https://dronexl.co/guides/dji-air-4-release-date/) (UNVERIFIED for Oct 2026) | | |

*\* slow-motion: recorded at high fps and flagged for slowed playback.*

**Implications for the editor**

- The full matrix spans 8-bit H.264, 10-bit 4:2:0 HEVC (the dominant pro mode), **10-bit 4:2:2 H.264 ALL-I at 1.2 Gbps** (Mavic 4 Pro), and **ProRes 422 HQ in MOV** (Mavic 3 Pro/Cine).
- Resolutions run up to 6K, plus 4:3 sensor modes (Avata 2, Neo), vertical 1512×2688, and 360° OSV.
- **Hardware decode caveat:**
  - 10-bit **4:2:2** H.264 and HEVC 4:2:2 are *not* decodable by most consumer GPU decoders (NVDEC added H.264 4:2:2 only on Blackwell; Intel Arc/QSV supports some 4:2:2). UNVERIFIED in detail; needs a preview spike. Plan **proxies** for ALL-I and ProRes.
  - **High-fps clips** (100/120/240) need a "conform to timeline fps" option (slow-motion interpretation), as in Resolve/Premiere.
- **Slow-motion flag:** DJI's `VideoStreamMeta.VideoStreamType` enum has `VIDEO_STREAM_TYPE_SLOW_MOTION = 2` (VERIFIED: `dvtm_library.proto`, see A.3). Whether a given model populates it is UNVERIFIED.
- **Free proxies: DJI `.LRF` files.** DJI writes low-resolution `.LRF` files next to the MP4: plain MP4 containers holding H.264, about 720p@30 (VERIFIED-community: [Adobe feature request](https://community.adobe.com/t5/premiere-pro-ideas/allow-use-of-lrf-files-from-dji-as-proxy/idi-p/14116888), [mavicpilots](https://mavicpilots.com/threads/lfr-file.136000/)). Their exact resolution, fps, and presence per model are UNVERIFIED. AeroDirector can use them as **instant proxies** for browsing and analysis before its own proxies finish rendering. Check that the LRF duration and frame count match the original.

### A.2 How D-Log / D-Log M / HLG are signalled

| Signal | What we know | Status |
|---|---|---|
| **VUI / `colr` color tags** (ffprobe `color_primaries/color_transfer/color_space`) | **D-Log M** clips (Mini 4 Pro) report **BT.709 / BT.709 / BT.709** in MediaInfo, so the tags are *wrong* for log. **HLG** clips: DJI HLG uses BT.2020 + HLG transfer (shown for Mavic 2 Pro). For current models `arib-std-b67` + `bt2020` is expected but not confirmed; Resolve "correctly identifies" DJI HLG as Rec.2100 HLG. | D-Log M tags: VERIFIED-community ([Grass Valley forum, via search snippet](https://forum.grassvalley.com/forum/editors/editing-with-edius/591295-dji-d-log-m-from-mini-4-pro-in-edius11)). HLG on current models: **UNVERIFIED** ([mavicpilots](https://mavicpilots.com/threads/dji-mavic-2-pro-hdr-hgl.46518/post-533581), [mavicpilots Resolve thread](https://mavicpilots.com/threads/editing-d-logm-video-with-davinci-resolve.150363/post-1702372)) |
| **SRT sidecar `color_md`** | Format-3/3b SRTs carry `[color_md: default\|dlog_m\|hlg]` **per frame**. | VERIFIED-community ([CallMarcus SRT reference](https://callmarcus.com/guides/dji-srt-format/), [SANS ISC diary](https://isc.sans.edu/diary/31014)) |
| **Embedded djmd protobuf** | DJI's own `dvtm_library.proto` (v02.01.16) defines `message ColorMode { enum ColorModeType { COLOR_MODE_DEFAULT=0; D_CINELIKE=1; D_LOG=2; … HLG=9; … DLOG_M=19; … DLOG2=22 } }`, `ColorSpace { DEFAULT, DGAMUT, REC709, BT2020, BT2100 }`, and `VideoStreamMeta { width, height, framerate, bit_depth, bit_format (YUV420/422), stream type (normal/slow-motion/timelapse/hyperlapse/HDR…) }`. The Osmo 360 schema (`dvtm_oq101.proto`) uses `ColorMode color_mode = 4` in `StreamMeta`. **Which drone schemas populate it is unknown.** ExifTool 13.59 does **not** surface a ColorMode tag for drones; set `-u` (Unknown=1) to see raw fields. | Proto definitions VERIFIED ([telemetry-parser `src/dji/dvtm_library.proto`](https://github.com/AdrianEddy/telemetry-parser/tree/master/src/dji)). Per-model population: **UNVERIFIED** |
| **udta / XMP / file name** | Make/model atoms are likely (`©mak`/`©mod`-style or DJI-specific udta); DJI file names `DJI_YYYYMMDDhhmmss_NNNN_D.MP4` on newer models, `DJI_NNNN.MP4` on older ones. | **UNVERIFIED**; check in the sample corpus |

**Recommended detector (ordered, each returns a value + confidence + provenance)**

1. **SRT `color_md`**: certain when present.
2. **djmd `ColorMode`**: decode it with our own Rust protobuf reader (prost) using the published `.proto` files. Certain when the field is populated.
3. **VUI transfer = `arib-std-b67`** → HLG (high confidence). **VUI = `smpte2084`** → PQ (DJI doesn't record PQ; only from post-processed files).
4. **Model capability table**: if the model can't record log (Neo, Neo 2), the answer is Normal.
5. **Image-statistics heuristic** for 10-bit HEVC clips tagged BT.709 with no SRT and no djmd ColorMode. Sample about 10 frames and compute:
   - luma 1st/99th percentile (log footage rarely reaches code values below ~10% or above ~85–90% of range)
   - mean chroma saturation (low in log)
   - histogram compression

   Classify Normal vs "probably D-Log M". **Label it a guess** in the UI ("D-Log M? — confirm").
6. **User override** per clip and per batch ("all clips from this card are D-Log M"). Always store the provenance.

### A.3 DJI embedded metadata (MP4 tracks, protobuf)

- **Track identification** (VERIFIED, from source: [telemetry-parser `src/dji/mod.rs`](https://github.com/AdrianEddy/telemetry-parser/blob/master/src/dji/mod.rs)). Detection checks for the box/codec tag `djmd` plus a handler name of `DJI meta` or `CAM meta`. ExifTool describes "protobuf-format DJI **djmd** and **dbgi** timed metadata". `dbgi` is a debug stream; ExifTool extracts it only with `-u -u` (Unknown=2) ([ExifTool DJI tags](https://exiftool.org/TagNames/DJI.html)).
- **Per-model schemas.** The first protobuf field (`1-1-1`) names the protocol. ExifTool 13.59 knows these:

  | Protocol | Device |
  |---|---|
  | `dvtm_Mini4_Pro.proto` | Mini 4 Pro |
  | `dvtm_Mini5Pro.proto` | Mini 5 Pro |
  | `dvtm_Air3.proto` | Air 3 |
  | `dvtm_Air3s.proto` | Air 3S |
  | `dvtm_wm261.proto` | Mavic 3 Pro |
  | `dvtm_wm265e.proto` | Mavic 3 |
  | `dvtm_Mavic4.proto` | Mavic 4 Pro |
  | `dvtm_AVATA2.proto` | Avata 2 |
  | `dvtm_dji_neo.proto` | Neo |
  | `dvtm_ac203.proto`, `dvtm_ac204.proto`, `dvtm_ac206.proto` | Osmo Action 4/5/6 |
  | `dvtm_PP-101.proto` | Osmo Pocket 3 |
  | `dvtm_oq101.proto` | Osmo 360 |
  | `dvtm_pm320.proto` | Matrice 30 |
  | `dvtm_wa345e.proto` | Matrice 4E |

  (VERIFIED: [ExifTool DJI Protobuf tags](https://exiftool.org/TagNames/DJI.html); current version 13.59, [exiftool.org](https://exiftool.org/))
- **Fields decoded by ExifTool** (they vary by model; VERIFIED from the same table):
  - `SerialNumber`, `Model`
  - `FrameInfo` (width/height/fps), `FrameNumber`, `TimeStamp`
  - `ISO`, `ShutterSpeed`, `FNumber`, `ColorTemperature`
  - `GPSInfo` (lat/lon), `AbsoluteAltitude`, `RelativeAltitude`
  - `DroneInfo` (drone pitch/roll/yaw), `GimbalInfo` (gimbal pitch/roll/yaw on Air 3/3S/Mini 4 Pro; Mavic 4 Pro via a community config)
  - accelerometer (Osmo Action)
- **Coverage gaps** (VERIFIED-community: [dji-drone-metadata-embedder `docs/MP4_TIMED_METADATA.md`](https://github.com/CallMarcus/dji-drone-metadata-embedder/blob/master/docs/MP4_TIMED_METADATA.md), MIT). Mini 5 Pro embedded data is "GPS + altitude only" in ExifTool, while Air 3S includes gimbal angles. `GPSDateTime` in the stream is true UTC. Minimum ExifTool versions:

  | Model | ExifTool ≥ |
  |---|---|
  | baseline `djmd`/`dbgi` | 13.05 |
  | Neo | 13.35 |
  | Air 3S | 13.39 |
  | Mini 5 Pro | 13.52 |
  | Mavic 4 Pro | 13.59 |

  Distro packages lag badly (Ubuntu 24.04 ships 12.76 → no DJI GPS).
- **Speed/velocity:** not in ExifTool's drone tables. It can be derived from GPS deltas. The proto library defines velocity messages; per-model population is UNVERIFIED.
- **Gyro/IMU for stabilization:** Avata 2, Neo, Neo 2, and the O3/O4 air units carry IMU data that Gyroflow uses for offline stabilization (VERIFIED: telemetry-parser README; DJI Avata 2/Neo spec pages say "supports offline stabilization Gyroflow" when EIS is off).

### A.4 SRT telemetry sidecar

- **Written only if** the user enables *Video Subtitles / Video Captions* in DJI Fly (camera → advanced settings). If it was off when recording, the telemetry is never recorded. Applies to current models too, including Air 3S and Mini 5 Pro (VERIFIED-community: [CallMarcus SRT reference](https://callmarcus.com/guides/dji-srt-format/), [DJI forum guide](https://forum.dji.com/thread-216503-1-1.html)). Some players display it as a subtitle; some workflows mux it as a subtitle track (UNVERIFIED for in-camera muxing on any current model).
- **Cadence:** one entry **per video frame** (e.g. `DiffTime: 33ms` at 30 fps, `40ms` at 25 fps) for all modern families (VERIFIED-community). Older models may differ (UNVERIFIED).
- **Layout families** (VERIFIED-community, [CallMarcus reference](https://callmarcus.com/guides/dji-srt-format/); model assignments in this table are community claims, verify against the corpus):

| Family | Models (claimed) | Shape |
|---|---|---|
| 1: bracketed | Mini 3 Pro, Mini 4 Pro, Air 2, DJI FPV | `[latitude: 59.32] [longitude: 18.07] [rel_alt: 1.300 abs_alt: 132.860] [iso : 2700] [shutter : 1/30.0] [fnum : 170]` |
| 2: GPS() function | Mavic Pro, Phantom 4, (Avata 2?) | `GPS(39.9062,116.3913,69.8) BAROMETER(91.2) HOME(…) D=5.2m H=1.5m` |
| 2b | Matrice 300 RTK | `GPS(36.6146,-6.1120,0.0M) BAROMETER:0.3M` |
| 2c: single-line | Phantom 4 RTK/Pro, Matrice 30? | `F/5.6, SS 400, ISO 100, EV 0, GPS (lon, lat, alt), HOME (…), D 698.70m, H 85.80m, H.S 0.00m/s, V.S 0.00m/s, F.PRY (…), G.PRY (…)`. Note: lon/lat order |
| 3: HTML-wrapped | Mavic 3, Air 2S, Air 3 | `<font size="36">SrtCnt : 1, DiffTime : 33ms\n2024-01-15 14:30:22,123\n[iso : 100] [shutter : 1/1000] [fnum : 280] [ev : 0] [ct : 5500] [color_md : default] [focal_len : 240] [latitude: …] [longitude: …] [rel_alt: 10.200 abs_alt: 142.760]</font>`. fnum ×100, focal ×10 |
| 3b: modern HTML | Mini 5 Pro, Air 3S, Mavic 4 Pro, Neo 2, Avata 360 | `<font size="28">FrameCnt: 1, DiffTime: 40ms\n2026-05-27 13:14:22.911\n[iso: 200] [shutter: 1/6400.0] [fnum: 1.8] [ev: -0.7] [color_md: dlog_m] [focal_len: 24.00] [latitude: …] [longitude: …] [rel_alt: 6.000 abs_alt: -122.769] [ct: 5263]</font>`. Literal decimals; Mavic 4 Pro adds `[ct: 5562, tint: 0]` |

**Parser design implications**

- Write a tolerant tokenizer, not a fixed regex. Strip HTML. Split into `[key: value]` groups that may hold multiple pairs (`rel_alt: … abs_alt: …`), allowing a space before the colon (`iso : 100`). Also handle the `NAME(a,b,c)` and `NAME:valueM` forms.
- **Unit normalization depends on the family.** Example: `fnum: 280` means f/2.8, while `fnum: 1.8` means f/1.8. Use a model or family hint, plus a sanity rule: a value > 30 means ×100.
- The SRT has **no speed, heading, distance or gimbal fields** in families 1/3/3b. **Derive** speed, heading and distance-from-home from GPS deltas with smoothing (as DJI_SRT_Parser does), using the first fix as home. Family 2 provides HOME/D/H, and 2c provides H.S/V.S/attitude.
- Timestamps are local time without a timezone in the SRT (UNVERIFIED). djmd `GPSDateTime` is UTC (VERIFIED-community), so prefer djmd for absolute time.

### A.5 Existing parsers and licenses

| Tool | What | License | Fit |
|---|---|---|---|
| **ExifTool** 13.59 | `-ee` extracts djmd/dbgi timed GPS/camera tags, all models above | Perl Artistic/GPL ("same terms as Perl"); Windows exe bundles Perl, about 11 MB (VERIFIED: [exiftool.org](https://exiftool.org/)) | Good as an **optional bundled sidecar process** for broad coverage. Pin ≥13.59. Slow on full scans (about 15 s/GB per CallMarcus, UNVERIFIED). Spawning a CLI keeps license separation clean |
| **telemetry-parser** (AdrianEddy / Gyroflow) | Rust; DJI djmd protobuf (Avata/Avata 2/O3/O4/Action/Neo/Neo 2/Osmo 360), GoPro, Sony, Insta360… | **MIT OR Apache-2.0** (VERIFIED: README + SPDX header) | **Best Rust base** for an in-process djmd reader, and it ships the DJI `.proto` files. crates.io version is stale (0.2.6, 2022), so use a git dependency or vendor it. Drone-specific schemas (Mini/Air/Mavic) are *not* in it; port the field paths from ExifTool's tables (facts, not code) |
| **DJI_SRT_Parser** (JuanIrache, npm `dji_srt_parser`) | JS SRT parser for many DJI formats; computes speeds/distances | MIT (VERIFIED, GitHub API) | Reference for format quirks; could run in the TS frontend, but better ported to Rust |
| **dji-drone-metadata-embedder** (CallMarcus) | Python CLI + Win/mac app; SRT parse/embed, GPX/KML/GeoJSON export, uses ExifTool for djmd | MIT (VERIFIED, GitHub API) | Excellent **format documentation**; its ExifTool config adds the Mavic 4 Pro gimbal block |
| **dji-log-parser** crate | Parses DJI flight logs (`.txt` FlightRecord) | not checked (UNVERIFIED) | For the later "flight route map" feature, using user-supplied flight logs |
| **Gyroflow** | Gyro stabilization app | GPL-3.0 (VERIFIED) | Don't link it. Interoperate via Gyroflow project files or its separately licensed plugins later |

### A.6 Official DJI LUTs: availability and terms

- **Availability (VERIFIED):** DJI's download center has per-model "**D-Log M to Rec.709 LUT**" entries, e.g. [Mavic 4 Pro](https://www.dji.com/au/downloads/softwares/mavic-4-pro-dlog-m-to-rec709-lut), [Avata 360](https://www.dji.com/au/downloads/softwares/avata-360-dlog-m-to-rec709-lut), [Lito X1](https://www.dji.com/au/downloads/softwares/lito-x1-dlog-m-to-rec709-lut), Flip, Mini 4 Pro, etc. DJI support lists the D-Log M models (Mini 4/5 Pro, Air 3/3S, Mavic 4 Pro, Avata 2, Flip, Osmo Pocket 3/4, Action 4–6, Osmo 360…) and says "only products that support D-Log mode will have LUT files… for some products… the LUT file is not available" ([DJI support article](https://support.dji.com/help/content?customId=01700007105&spaceId=17&re=US&lang=en&documentType=&paperDocType=ARTICLE)).
- **Terms:** neither the download pages nor the support article contain a license or redistribution grant (VERIFIED: nothing found). Under default copyright, **do not redistribute** (consistent with brief §13). AeroDirector should:
  1. detect the model and color mode
  2. show "Download the official LUT for *DJI Mini 4 Pro* from DJI" with a deep link
  3. let the user drop the `.cube` into a **LUT library**, keyed by model + color mode, used automatically for future clips
  4. store only a hash and path in projects, never embed the LUT
- **Math:** DJI's **D-Log / D-Gamut whitepaper** (2017) publishes the D-Log OETF/EOTF formulas ([PDF mirror](https://xcopter.com/download/D-Log_D-Gamut_Whitepaper.pdf); VERIFIED-community; the official DJI URL was not located). **No D-Log M curve or gamut has been published.** Community workflows use the DJI LUT, or a Resolve CST with approximations; one forum claims D-Gamut + ARIB HLG gamma is close (UNVERIFIED, [mavicpilots](https://mavicpilots.com/threads/grading-d-log-m-in-resolve.141460/)). Resolve's built-in "DJI D-Log" CST is for D-Log, **not** D-Log M, and users report oversaturation (VERIFIED-community).

### A.7 Practical D-Log M → Rec.709 workflow for AeroDirector

1. **Ingest:** detect D-Log M (A.2). Look up the user's LUT for that model in the library. If missing, prompt once per model.
2. **Pipeline order:**
   - Decode to float (RGB, 16-bit or 32-bit), honoring the *actual* YUV range and matrix.
   - Caveat: DJI's tags may say BT.709 limited range; treat D-Log M 10-bit as **limited range BT.709 matrix** unless the sample corpus shows otherwise (UNVERIFIED).
   - Run the **input transform**: DJI LUT (D-Log M → Rec.709 display) at user-adjustable intensity.
   - Apply grading controls (exposure, contrast, …).
   - Output Rec.709 / BT.1886.
   - Pro option for later: grade *before* the LUT (in log space), which matches colorist practice and gives better results. Expose this as a "Grade in log" toggle; the default is LUT-first for simplicity.
3. **Implementation:**
   - **Preview:** a 3D LUT as a GPU texture (33³ or 65³) with **tetrahedral** interpolation in a shader (WebGPU/wgpu).
   - **Export:** FFmpeg `lut3d` (supports `.cube`, `interp=tetrahedral`; VERIFIED: [FFmpeg filters doc](https://ffmpeg.org/ffmpeg-filters.html#lut3d-1)), or the same shader in a native renderer so preview and export match.
4. **HLG clips:**
   - Option (a): edit an HDR timeline (Rec.2100 HLG) and export HLG HEVC 10-bit.
   - Option (b): tone-map to Rec.709 (FFmpeg `zscale` + `tonemap`, or `libplacebo`, which needs a Vulkan-capable FFmpeg build).
   - Default for drone/social output: (b), with a "Keep HDR" export option.
5. **Validation:** for each model's LUT, render a test chart or known frame and compare with Resolve output. Add golden-image tests to CI using a small user-provided fixture. Never commit DJI assets.

---

## B. SkyCut (`smhunt/skycut-drone-video-pipeline`)

### B.1 License — **no license; code reuse NOT allowed**

- **VERIFIED:**
  - GitHub API returns `"license": null` (fetched 2026-10-05).
  - A shallow clone of HEAD `310e846` (2026-09-27, v0.7.1) contains **no LICENSE/COPYING file**, and README/package.json/CLAUDE.md have no license statement.
  - `package.json` has no `license` field.
  - Repo created 2026-07-05; 1 star; TypeScript.
- **Meaning:** under default copyright, all rights are reserved. GitHub's ToS lets users view and fork on GitHub, but grants **no right to copy, modify, or redistribute** code in another product.
- **Decision:** **treat SkyCut strictly as conceptual inspiration. Do not copy code, schemas verbatim, prompts, or UI.** Reimplement independently. If reuse is ever wanted, ask the author (`smhunt`) for an explicit license.
- Its vendored `web/vendor/plyr.*` is Plyr (MIT, third party); irrelevant to us.

### B.2 Architecture and concepts (from README, docs/README.md, src/)

- **Stack:**
  - Node 20+ TypeScript ESM
  - `@modelcontextprotocol/sdk` (stdio, `registerTool` with zod + `structuredContent`)
  - zod schemas as the source of truth
  - `better-sqlite3` (WAL), `execa` for ffmpeg/ffprobe
  - `@anthropic-ai/sdk` (vision + director, `claude-sonnet-4-6`)
  - vitest (59 tests, AI mocked)
  - a vanilla-JS web chat UI with SSE
  - macOS-first (VideoToolbox encoders)
- **Pipeline:** `scan → analyze (vision) → footage graph → propose cut → human approve → render`.
- **12 MCP tools:** `health`, `list_volumes`, `init_project`, `scan_footage`, `analyze_footage(force, confirm)`, `search_moments(filters)`, `propose_cut(brief, duration_s, style, music_path)`, `get_timeline(version)`, `apply_timeline_edit(edits|timeline)`, `render_preview`, `render_final(version)` (explicit version required), `project_status`.
- **Indexing:**
  - `clip_id = sha1(rel_path:size_bytes)[:12]`, stable across remounts.
  - ffprobe metadata goes into a `clips` table plus `manifest.json`.
  - GPS comes only from QuickTime `location` tags.
  - **No DJI-specific parsing:** no SRT, djmd, color profile, or LRF use.
- **Proxies:** 720p H.264 at about 5 Mbps, no audio, on the internal disk. The **source drive is read-only** and may disconnect; previews keep working from proxies.
- **Keyframe analysis:**
  - Samples 1 frame / 4 s as 768 px JPEGs, sent to Claude vision in batches of 8.
  - Per-frame JSON: subjects, movement ∈ {orbit, push-in, pull-back, flyover, pan, static, reveal}, exposure/horizon/stability flags, aesthetic 0–10, notes.
  - Cost gate: more than 500 frames requires `confirm: true`.
  - Responses are zod-validated with salvage. Timestamps are taken from the app, not echoed by the model.
- **Footage graph:** SQLite `segments` (clip_id, t_in, t_out, subjects, movement, avg_aesthetic, quality flags, notes), built by merging consecutive frames with identical subjects and movement. The director sees the **top about 150 segments as compact JSON, never pixels**, so a cut proposal is a single cheap LLM call, validated with one retry.
- **Immutable timeline revisions:**
  - `timelines/vN.json` is written with `wx` (fail-if-exists).
  - Edits are a discriminated union: `insert`, `remove`, `reorder`, `retrim`, `set_transition`, `set_music`, `set_text_overlays`.
  - Every edit validates, then saves `vN+1`; the web UI shows a version diff.
  - Chat-agent edits and drag edits share one code path.
- **Timeline schema:** single video track; clips with `in_s/out_s` (float seconds), `speed` 0.25–4, `transition_out` (xfade, ≤3 s); one music bed (gain, fade-out); text overlays; output w/h/fps.
- **Render:**
  - Stage 1 normalizes each clip (trim → setpts speed → scale/pad → fps → yuv420p).
  - Stage 2 folds clips pairwise into one `filter_complex` (xfade/concat), adds PNG text overlays (their ffmpeg lacked freetype), then music: loop → atrim → loudnorm −18 LUFS → gain → afade.
  - Every ffmpeg command is logged.

### B.3 What AeroDirector should take (as ideas) and what to do differently

| Take (concept) | Do differently |
|---|---|
| Read-only source + resilient-to-unplug + proxies on internal disk | Add DJI-aware ingest (SRT, djmd, LRF-as-instant-proxy, color profile) |
| Stable content-based clip identity | Hash **content** (e.g. size + head/tail chunk hash + duration), not `rel_path`, so renamed or moved files still match |
| Hierarchical analysis; LLM sees **compact segment JSON**, not frames | Do most analysis **locally** (CV + ONNX + telemetry). LLM vision only on contact sheets, on request (brief §20/§21) |
| Cost gate + explicit confirmation before expensive AI | Same, plus a cache keyed by (clip hash, analyzer version, params) |
| Immutable timeline versions + structured edit ops + diff | Add an **operation log** (event-sourced) so humans and AI can undo or branch. Use **rational time** and multi-track; edits reference stable item IDs |
| No auto-finalize; explicit version to render | Same; MCP safety (brief §25) |
| Injected AI client interfaces; model output treated as untrusted and validated | Same, provider-agnostic (Claude Code / Codex / API) |
| Full ffmpeg command audit log | Same, plus a structured job log in the task manager |

---

## C. Open-source NLE / editor architectures

### C.1 Survey (licenses VERIFIED from LICENSE/COPYING files on default branches, 2026-10-05)

| Project | License | Architecture notes | Lesson for AeroDirector |
|---|---|---|---|
| **MLT** (framework) | **LGPL-2.1** | Services: **producer, filter, transition, consumer**. **Pull model**: "a consumer requests MLT Frame objects from the producer". Frames carry deferred image/audio callbacks (lazy evaluation; image fetched only on `get_image`). **Playlist** = track (sequence of producers with in/out); **multitrack** + **tractor** + **field** (filters/transitions planted in the field). Threading belongs to the consumer. Positions are integer frames at the profile fps (`mlt_position` = int32 by default). ([MLT framework docs](https://www.mltframework.org/docs/framework/)) | The best proven model for a render graph. **Pull + lazy + frame-numbered** is ideal for scrubbing. LGPL allows dynamic linking, but MLT on Windows means a Qt-less C build with heavy dependencies. Copy the *pattern*, not the library |
| **Kdenlive** | GPL-3 | Qt/QML UI over MLT; project file = MLT XML + Kdenlive extensions; proxy clips; timeline model in C++ with undo via command lambdas | Proxy-mapping UX; OTIO adapter exists (`otio-kdenlive-adapter`) |
| **Shotcut** | GPL-3 | Qt UI on MLT; MLT XML as the project format | Shows MLT XML working as a portable project format |
| **OpenShot / libopenshot** | libopenshot **LGPL-3**, app GPL-3 | C++ lib: `Timeline`, `Clip`, `Keyframe` (Bezier/linear/constant points), `Fraction` fps (int num/den), JSON (de)serialization of the whole project, FFmpeg reader, frame cache | Animatable properties as **keyframe curves**; JSON-serializable project. Known history of performance and stability issues, so not a model for playback |
| **Olive** (0.2 dev) | GPL-3 | **Node-based** everything (clips, tracks, effects are nodes); GPU (OpenGL) compositing; background **disk cache** pre-rendering frames; OCIO color management; time = `olive::core::rational` wrapping FFmpeg `AVRational` (VERIFIED: [olive-editor/core rational.h](https://github.com/olive-editor/core)). Development **stalled** (last push Dec 2024; still "alpha, highly unstable") | Node graph + rational time + OCIO are the right ideas. But a fully general node UI is scope creep; keep a node graph *internally* (brief §16 effect graph) with a simple stack UI. Cache frames keyed by a hash of the graph at time t (UNVERIFIED as Olive's exact scheme) |
| **LosslessCut** | GPL-2 | Electron + bundled FFmpeg. Segment list over one source; keyframe-snapped stream copy (`-ss` before `-i`) plus experimental "smart cut" (re-encode only up to the next keyframe); HTML5 `<video>` playback with FFmpeg fallback for unsupported codecs | **Lossless "export selects"** from DJI long-GOP HEVC (fast culling exports). Segment-list UX for review mode (brief §44) |
| **Remotion** | **Custom "Remotion License"**: free for individuals, ≤3-employee companies, non-profits; **company license required** otherwise; may not sell a derivative of Remotion (VERIFIED: [LICENSE.md](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md)) | React components rendered per frame (`useCurrentFrame`, `fps`, `durationInFrames`); renders via headless Chromium + FFmpeg | Good **frame-indexed template** model for titles. **The license is a commercial-distribution risk** if AeroDirector is sold by a company with more than 3 people. Prefer own WebGPU/Canvas title templates rendered by our engine, or keep Remotion as a user-installed optional plugin |
| **OpenTimelineIO** | **Apache-2.0** | Interchange model: `Timeline → Stack → Track → {Clip, Gap, Transition, nested Stack/Track}`; Clip has `source_range` into a `MediaReference.available_range`; `RationalTime(value, rate)` and `TimeRange`; transitions use `in_offset/out_offset` and don't change track length; effects/markers/metadata dicts. Native `.otio`/`.otioz`; adapters (FCP XML, AAF, EDL, Kdenlive…) moved to separate repos / `OpenTimelineIO-Plugins` (VERIFIED: [README](https://github.com/AcademySoftwareFoundation/OpenTimelineIO), [structure docs](https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-timeline-structure.html)). **`RationalTime` stores `double _value, _rate`** (VERIFIED: `src/opentime/rationalTime.h`). Rust binding `vfx-rs/opentimelineio-bind` is community-maintained and Linux-focused (UNVERIFIED for Windows) | **Use OTIO as the export/import format** (Resolve imports OTIO natively; UNVERIFIED version). Model our structure *compatibly* (stack/track/clip/gap/transition, source_range), so mapping is trivial. Write `.otio` JSON from Rust directly with serde, without the C++ lib. Don't adopt double-based time internally |
| **mpv / libmpv** | GPL-2+ by default; **LGPL-2.1+ when built with `-Dgpl=false`** (VERIFIED: [Copyright](https://github.com/mpv-player/mpv/blob/master/Copyright)) | Excellent decoder/renderer (hwdec, libplacebo, HDR tone mapping) | A candidate preview engine for the separate preview spike; needs an LGPL build to stay license-flexible |
| **Rust editors (2026)** | **Clypra** (MIT; Rust + Tauri v2 + React 19, FFmpeg decoder pool with D3D11VA, LRU cache), nle-engine, Meridian, UltimateSlice (GStreamer+FFmpeg), Clipstrike (egui/wgpu + GStreamer) ([GitHub topic search](https://github.com/topics/video-editor?l=rust)) | All young. Clypra's stack is **identical to AeroDirector's candidate**, so read its frame-transport approach for the preview spike. Its repo docs returned 404 on a second fetch; maturity and claims are UNVERIFIED |
| **Rust media libs** | `ffmpeg-next` (WTFPL wrapper; FFmpeg itself LGPL/GPL by build), `rsmpeg` (MIT), `gstreamer-rs` (MIT/Apache; GStreamer LGPL) | | FFmpeg via `rsmpeg`/`ffmpeg-next` with an **LGPL FFmpeg build** (no `--enable-gpl`, so no x264/x265; use hardware encoders NVENC/QSV/AMF plus libsvtav1/openh264) to keep closed-source distribution possible. Decide this licensing early |

### C.2 Timeline data-model lessons

1. **Time is rational, stored as integers.**
   - Represent time as `i64` ticks at a fixed **timeline time base**, and convert media time with exact rational math (`av_rescale_q`-style, rounding defined once).
   - Rates are rationals (`30000/1001`, `24000/1001`, 25, 50, 60, 120…); DJI uses both integer and NTSC-style rates (UNVERIFIED per model).
   - Floats accumulate error and break frame-exact equality (SkyCut uses float seconds; OTIO uses doubles and needs `nearest_valid_timecode_rate` hacks).
2. **Frames vs seconds.**
   - The *timeline* is frame-quantized at the sequence rate: edits snap to frame boundaries.
   - *Media* references keep their native time base.
   - Mixed-rate clips (DJI 4K/120 slo-mo on a 25p timeline) need an explicit **conform policy**: retime to the timeline fps (slow motion), resample (frame drop/blend/optical flow), or keep the original speed.
   - Audio is sample-accurate (e.g. 48 000 time base); don't quantize audio edits to video frames.
3. **Edit decision = (media ref, source range, timeline placement, speed/time-map, effects stack).**
   - Follow OTIO: `source_range` lives on the clip, `available_range` on the media.
   - Speed ramps are a **time-map curve** (keyframed), not a scalar.
   - Transitions overlap neighbors via in/out offsets and don't change track length (OTIO semantics).
4. **Stable IDs plus an operation log.**
   - Every item gets a UUID. Edits are ops (`insert`, `ripple_delete`, `trim`, `slip`, `slide`, `move`, `set_param`, …) applied to an immutable snapshot, which yields revision N+1 (SkyCut idea, generalized).
   - This gives undo/redo, AI-proposal branches ("AI cut v3 vs mine"), diffs, and MCP auditability for free.
   - Persist snapshots as JSON (portable, brief §10) plus ops in SQLite.
5. **Multi-track from day one** (video stack + music + SFX + titles), even if the MVP UI shows one video track. MLT's playlist/tractor and OTIO's stack/track agree on this shape.
6. **Interchange:** export OTIO (and FCPXML via OTIO adapters offline) so users can finish in Resolve or Premiere. Import OTIO for round trips.

### C.3 Render-graph lessons

1. **Pull-based, lazy, per-frame evaluation** (MLT, Olive): the consumer (preview or export) asks for frame *t*. The graph resolves which clips are active, then decodes, effects, and composites only what's needed. The same graph serves preview (proxy media, lower resolution) and export (originals): a **single code path** keeps WYSIWYG.
2. **Media resolution is a graph input:** proxy vs original vs LRF is chosen per render context, not baked into the timeline (Kdenlive proxies, SkyCut previews).
3. **GPU float pipeline** (Olive): decode → upload as YUV textures → convert to linear/working space (OCIO-style input transform, our DJI LUT) → effects → output transform. Using wgpu/WebGPU shaders for both preview and export prevents preview/export drift. FFmpeg filter graphs as the *export* engine (SkyCut) are simpler but **diverge from preview**. Use them only for MVP or fallback.
4. **Caching:** cache decoded frames (LRU) and rendered frames keyed by a hash of (graph subtree + time + quality). Pre-render in the background around the playhead (Olive disk cache).
5. **Concurrency:** decoders are expensive and stateful. Use a **decoder pool** per media file and GOP-aware seeking (Clypra, MLT consumers). For long-GOP HEVC, keep "nearest keyframe + decode forward" fast, or use proxies, which are all-intra or short-GOP.
6. **Effects as nodes with typed params and keyframes** (OpenShot keyframes, Olive nodes). Params are animatable curves evaluated at a rational time.

### C.4 Beat / music-analysis libraries (licensing for Windows bundling)

| Library | License | Notes |
|---|---|---|
| librosa | **ISC** (VERIFIED) | Python only. Algorithms (onset strength via spectral flux, tempo via autocorrelation/tempogram, **Ellis 2007 DP beat tracker**) are textbook and easy to **reimplement in Rust** (rustfft) |
| aubio | **GPL-3** (VERIFIED) | C; onset/tempo/beat. GPL means no linking into a closed app |
| Essentia | **AGPL-3** (VERIFIED) | C++; strongest MIR toolkit; a commercial license is available from MTG/UPF (UNVERIFIED terms). Avoid unless licensed |
| madmom | Code BSD-style; **models CC BY-NC-SA 4.0** (VERIFIED) | The models are non-commercial, so they can't ship in a commercial product |
| **Beat This!** (CPJKU, ISMIR 2024) | **MIT, code and published weights** (VERIFIED: README "code and the published model weights are released under the MIT license"; note some *training data* has restrictive licenses) | Beats + downbeats with no DBN; PyTorch. **ONNX export feasible but UNVERIFIED** (spectrogram front-end must be reimplemented in Rust). Best permissive ML option |
| All-In-One (mir-aidj) | MIT (VERIFIED) | Beats, downbeats, **sections (intro/verse/chorus…)**. Needs Demucs source separation + NATTEN, so too heavy to bundle; possible "advanced optional download" |
| `beat-detector` crate | MIT (VERIFIED) | Rust, real-time onset/beat detection; simple, good for "energy hit" markers, not musically precise downbeats |
| qm-dsp (Mixxx/Sonic Visualiser), BTrack, bliss-rs | GPL-2 / GPL-3 / GPL-3 (VERIFIED) | Avoid linking |

**Recommendation:**
- **Phase 1:** Rust DSP:
  - decode with FFmpeg → mono 22.05 kHz
  - STFT → log-mel spectral flux onset envelope
  - tempo via autocorrelation/tempogram (prior around 120 BPM)
  - DP beat tracking (Ellis)
  - downbeat guess via bar-phase energy accents
  - sections/"drops" via RMS + spectral novelty (self-similarity checkerboard kernel, Foote 2000)
  - Fully permissive, no Python.
- **Phase 2:** optional Beat This! ONNX model (about 20 MB, UNVERIFIED) for accurate downbeats.

---

## D. Footage-intelligence local stack on Windows (no Python bundling)

### D.1 Runtime

- **ONNX Runtime from Rust:** `ort` crate (MIT/Apache; **v2.0.0-rc.13**; EPs CUDA, TensorRT, **DirectML**, OpenVINO, WebGPU, CoreML; docs advise "Use DirectML on Windows if NVIDIA EPs are not available") (VERIFIED: [ort docs](https://ort.pyke.io/perf/execution-providers)).
- **DirectML status:** "**DirectML is in sustained engineering**". It still works, but new features go to **Windows ML (WinML)**. WinML is recommended on Windows 11 24H2+ and provides the same ORT APIs with automatic EP download and selection (VERIFIED: [ORT DirectML EP docs](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html), [Microsoft Learn Windows ML](https://learn.microsoft.com/windows/ai/new-windows-ml/overview)).
- **DirectML constraints:** opset ≤20; `enable_mem_pattern=false`; sequential execution; **one `Run` at a time per session** (VERIFIED, same doc). Use one session per worker.
- **Plan:**
  - ship `ort` with DirectML (works on Win10 1903+ and every GPU vendor)
  - CPU EP fallback
  - optional CUDA/TensorRT for NVIDIA users
  - evaluate WinML as a later swap
- Pure-Rust alternatives for tiny models: `tract`, `rten`, `candle` (MIT/Apache). They are slower but have zero native dependencies.

### D.2 Analysis modules and feasibility

| Need (brief §20) | Approach | Local feasibility | Notes |
|---|---|---|---|
| **Shot / scene boundaries** | Drone clips are usually **one continuous take**, so "shots" really mean **segments within a take** (motion or content changes). Use **PySceneDetect-style detectors reimplemented in Rust** on downscaled frames: Content (HSV + edge weighted delta, threshold 27), Adaptive (rolling-average ratio, 3.0), Threshold (fades), Hash (DCT pHash, 0.395), Histogram (Y histogram, 0.05) (VERIFIED: [PySceneDetect 0.7.1 detectors](https://www.scenedetect.com/docs/latest/api/detectors.html); BSD-3). **TransNetV2** (MIT, VERIFIED) for real cuts in imported edited/FPV material. Needs an ONNX export (the repo ships TF and PyTorch inference; no official ONNX found, UNVERIFIED); input 48×27 RGB frame windows, so cheap | **High** | Segment primarily by **telemetry + motion change** (D.3), and use pixel detectors as a backstop |
| **Blur / sharpness** | Variance of Laplacian or Tenengrad on luma at about 960 px; normalize per clip (drone scenes vary); motion-blur direction via gradient anisotropy | **High**, pure Rust (`image`/`imageproc`) or OpenCV | Compare to the clip median rather than absolute thresholds |
| **Exposure / clipping / noise** | Luma histogram percentiles; % pixels at code value ≥ 1019 or ≤ 4 (10-bit) **computed after the input transform** (log footage looks "underexposed" otherwise); noise via high-pass residual in flat regions | **High** | Color-profile detection (A.2) must run first |
| **Stability / vibration / jello** | Global motion residual jitter (high-frequency part of the frame-to-frame transform); djmd IMU where present | **High** | |
| **Horizon tilt** | Telemetry gimbal roll (Air 3/3S/Mini 4 Pro djmd) first; else Hough-line dominant horizontal angle on the sky/ground boundary | Medium | |
| **Duplicate / near-duplicate frames and clips** | pHash per keyframe; SigLIP embedding cosine | **High** | Also finds "same location, different flight" |
| **Camera-motion classes** | **Telemetry first** (D.3), then **global optical flow**: estimate a per-frame homography/affine from sparse features (ORB/FAST + RANSAC) or dense **DIS optical flow** (OpenCV, Apache-2.0; Rust bindings `opencv` crate MIT, VERIFIED) on 320–480 px frames. Decompose into translation (pan/tilt/lateral), **divergence** (zoom/push-in/pull-back: positive = push-in), **curl** (roll), plus parallax residual. **Orbit** = steady lateral translation + yaw rate with a fixed center of interest (flow pivot), confirmed by GPS arc + heading change. **Reveal** = forward/up motion with a large flow-magnitude/occlusion change and rising saliency/edge density (heuristic). **Top-down** = gimbal pitch ≈ −90° (telemetry) or a texture-only frame with no sky | Medium-High | **FFmpeg motion vectors are unusable for DJI 10-bit:** `export_mvs` side data is produced via `mpegutils.c` (H.264/MPEG family); the HEVC decoder has no MV export (VERIFIED: grep of FFmpeg master, `libavcodec/hevc/hevcdec.c` has no `MOTION_VECTORS`). Learned flow (RAFT, BSD-3) works in ONNX but is heavy; classical DIS flow is enough for classification |
| **Semantic tags + search** ("sunset over water", "red car") | **SigLIP 2** image/text embeddings: `google/siglip2-base-patch16-224/256` **Apache-2.0** (VERIFIED, HF API); ONNX ports at `onnx-community/siglip2-base-patch16-224-ONNX` (fp16/int8/q4 variants, VERIFIED). Zero-shot tagging = cosine vs a prompt vocabulary (water, mountain, forest, urban, building, people, vehicle, sunset…). Store vectors in SQLite via **sqlite-vec** (MIT/Apache, VERIFIED) or `usearch` (Apache-2.0) | **High**: base model around 90 M (vision) parameters; DirectML ok (UNVERIFIED perf) | Alternatives: OpenAI CLIP ViT-B/32 (MIT), LAION OpenCLIP ViT-B/32 (MIT). **Avoid Apple MobileCLIP/MobileCLIP2: `apple-amlr` license** (VERIFIED, HF tag), which is research-only |
| **Aesthetic / "interest" scores** | LAION-style linear aesthetic head on CLIP/SigLIP embeddings (retrain a small MLP; needs a permissive dataset, UNVERIFIED), plus heuristics: rule-of-thirds saliency, colorfulness, golden-hour (sun elevation from GPS + UTC time, SunCalc math), motion smoothness | Medium | The LLM can refine top candidates from contact sheets (brief §21) |
| **Opening/closing/transition suitability** | Rules over features: wide establishing shot + slow forward/rise + high aesthetic → opener; pull-back/rise-away/sunset → closer; matching motion direction and color between neighbors → transition-friendly | **High** (rules) | This is where a "director" LLM adds value, working on compact JSON |
| **Subject detection** (people/vehicles/boats) | YOLO-family ONNX. **Licensing caution:** Ultralytics YOLOv8/11 are **AGPL-3** (UNVERIFIED here, widely known). Prefer **RT-DETR** (Apache-2.0) or YOLOX (Apache-2.0) exports | Medium | Optional; SigLIP zero-shot covers coarse tags |

### D.3 Telemetry-driven movement classification (cheap, and drone-specific)

From SRT/djmd per-frame (lat, lon, rel_alt, gimbal pitch/yaw/roll, drone yaw where available), smoothed over about 0.5–1 s windows:

- **Hover:** horizontal speed < 0.5 m/s and |vertical speed| < 0.3 m/s
- **Rise / descend:** vertical speed of ±(>0.5) m/s dominant
- **Forward / backward / lateral:** velocity vector vs camera heading (gimbal yaw): dot product → forward/back; cross product → lateral (truck)
- **Orbit:** heading (yaw) rate roughly constant ≠ 0, plus a curved GPS path whose curvature center stays where the camera points. Fit a circle; low radius variance means orbit
- **Pan:** yaw rate ≠ 0 with near-zero translation
- **Tilt:** gimbal pitch rate ≠ 0
- **Top-down:** gimbal pitch ≤ −80°
- **FPV / fast:** speed > ~12 m/s or Avata model + high angular rates

Mark the **source of each label** (telemetry / optical-flow / LLM) and fuse: telemetry wins when present, flow fills gaps, LLM only for semantics. Status: **design proposal (UNVERIFIED accuracy)**. Validate on the sample corpus.

### D.4 Hierarchical pipeline (matches brief §20)

1. **Ingest** (seconds per clip): ffprobe + djmd/SRT parse, color profile, LRF detection, content hash.
2. **Cheap pass** on LRF/proxy at 2–5 fps: luma stats, blur, pHash, global flow, scene-change scores → segments.
3. **Embedding pass** at about 1 fps (or per segment midpoint plus every 2 s): SigLIP vectors → tags, search, dedup.
4. **Scoring:** rules + aesthetic head → segment scores (the "footage graph").
5. **Contact sheets** of the top segments → optional LLM vision (Claude Code/Codex), cached by (segment hash, prompt version).
6. **Director (LLM)** receives compact JSON of segments + music beat grid → proposes ops on the timeline.

All results go in SQLite, keyed by `(media_content_hash, analyzer_id, analyzer_version, params_hash)` so nothing is recomputed unnecessarily.

---

## E. Open questions / spikes to schedule

1. **Sample corpus (blocking):** real clips from Mini 4 Pro, Mini 5 Pro, Air 3S, Mavic 4 Pro (incl. ALL-I 4:2:2), Avata 2, Neo/Neo 2. Cover each color mode, with SRT on and off. Capture:
   - VUI tags (HLG = `arib-std-b67`?)
   - udta/model atoms
   - djmd ColorMode population
   - LRF specs
   - SRT family per model
   - YUV range
2. **djmd decoding in Rust:** prost + telemetry-parser's `.proto` files, plus field paths for drone schemas taken from ExifTool tables. Fallback to a bundled ExifTool ≥ 13.59 subprocess.
3. **Preview engine spike** (separate task): HEVC 10-bit and H.264 4:2:2 hardware decode on Windows (D3D11VA/NVDEC/QSV/AMF) and frame transport into Tauri (WebView2). Compare with Clypra's approach, libmpv (LGPL build), and native wgpu.
4. **FFmpeg license posture:** LGPL build (no x264/x265) vs GPL. Affects bundling and closed-source distribution.
5. **Beat This! → ONNX export** and its Rust spectrogram front-end. Benchmark against the Rust DSP baseline on a small permissively licensed music set.
6. **SigLIP 2 on DirectML:** latency per frame on an iGPU vs a dGPU; int8/fp16 variants.

---

## F. Source index

- DJI specs: [Mini 4 Pro](https://www.dji.com/mini-4-pro/specs) · [Mini 5 Pro](https://www.dji.com/mini-5-pro/specs) · [Air 3](https://www.dji.com/air-3/specs) · [Air 3S](https://www.dji.com/air-3s/specs) · [Mavic 3 Pro](https://www.dji.com/mavic-3-pro/specs) · [Mavic 4 Pro](https://www.dji.com/mavic-4-pro/specs) · [Avata 2](https://www.dji.com/avata-2/specs) · [Neo](https://www.dji.com/neo/specs) · [Avata 360](https://www.dji.com/avata-360/specs) · [Lito X1](https://www.dji.com/lito-x1/specs) · [Neo 2 (newsshooter)](https://www.newsshooter.com/2025/11/13/dji-neo-2/)
- DJI LUTs/D-Log: [DJI support: D-Log models & LUTs](https://support.dji.com/help/content?customId=01700007105&spaceId=17&re=US&lang=en&documentType=&paperDocType=ARTICLE) · [Mavic 4 Pro LUT](https://www.dji.com/au/downloads/softwares/mavic-4-pro-dlog-m-to-rec709-lut) · [D-Log/D-Gamut whitepaper (mirror)](https://xcopter.com/download/D-Log_D-Gamut_Whitepaper.pdf)
- Metadata: [ExifTool DJI tags](https://exiftool.org/TagNames/DJI.html) · [ExifTool home/license](https://exiftool.org/) · [ExifTool history](https://exiftool.org/history.html) · [telemetry-parser](https://github.com/AdrianEddy/telemetry-parser) · [DJI_SRT_Parser](https://github.com/JuanIrache/DJI_SRT_Parser) · [dji-drone-metadata-embedder](https://github.com/CallMarcus/dji-drone-metadata-embedder) · [CallMarcus SRT reference](https://callmarcus.com/guides/dji-srt-format/) · [SANS ISC: DJI video metadata](https://isc.sans.edu/diary/31014)
- SkyCut: [repo](https://github.com/smhunt/skycut-drone-video-pipeline) (HEAD 310e846, no LICENSE)
- NLE: [MLT framework docs](https://www.mltframework.org/docs/framework/) · [OTIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO) · [OTIO structure](https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-timeline-structure.html) · [Olive](https://github.com/olive-editor/olive) · [Remotion license](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) · [mpv Copyright](https://github.com/mpv-player/mpv/blob/master/Copyright) · Kdenlive/Shotcut/MLT/libopenshot/LosslessCut COPYING files on GitHub
- Audio: [librosa](https://github.com/librosa/librosa) · [aubio](https://github.com/aubio/aubio) · [Essentia](https://github.com/MTG/essentia) · [madmom LICENSE](https://github.com/CPJKU/madmom/blob/main/LICENSE) · [Beat This!](https://github.com/CPJKU/beat_this) · [All-In-One](https://github.com/mir-aidj/all-in-one) · [beat-detector](https://github.com/phip1611/beat-detector)
- Vision/runtime: [ort EPs](https://ort.pyke.io/perf/execution-providers) · [ORT DirectML EP](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html) · [Windows ML](https://learn.microsoft.com/windows/ai/new-windows-ml/overview) · [PySceneDetect detectors](https://www.scenedetect.com/docs/latest/api/detectors.html) · [TransNetV2](https://github.com/soCzech/TransNetV2) · [SigLIP2 HF](https://huggingface.co/google/siglip2-base-patch16-224) · [SigLIP2 ONNX](https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX) · [sqlite-vec](https://github.com/asg017/sqlite-vec) · [opencv-rust](https://github.com/twistedfall/opencv-rust) · FFmpeg source (`libavcodec/mpegutils.c`, `libavcodec/hevc/hevcdec.c`)
