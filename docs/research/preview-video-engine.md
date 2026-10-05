# AeroDirector: preview/video engine research and Phase 0 acceptance contract

Research date: **2026-10-05**, Windows 11 x64 target. Scope: read-only planning against `Hlavny Prompt.txt`, particularly §3 (lines 141–218), §11 (577–618), §12 (622–655), §37 (1667–1685), and §38 (1689–1721). No application, installer, dependency, or repository configuration was changed. The only project file written is this report. Smoke tests generated compressed data in memory or discarded encoded packets through FFmpeg's null muxer; no media files were written.

## 1. Decision and evidence convention

**Recommendation — UNVERIFIED architectural judgment:** retain Tauri 2 for the shell, but make the preferred timeline engine **native FFmpeg demux/decode plus an application-owned GPU compositor and clock**. First prove D3D11VA → D3D11 compositor/presentation on Windows. Consider wgpu/WGSL only after proving the D3D11/D3D12 resource bridge, or explicitly accepting a measured CPU upload path for proxies. Run the same compositor offscreen for final rendering, with FFmpeg encoding/muxing. Do not make original HEVC availability depend on WebView2's platform codec configuration.

**Fallback — UNVERIFIED architectural judgment:** LGPL libmpv for source/proxy playback and playback of **cached timeline sections produced by the canonical FFmpeg render plan**. This is a credible smaller MVP, but complex edits require a render/cache step before faithful playback. It does not establish arbitrary live multitrack effects. If native/webview composition fails, use a dedicated native preview window first; if an integrated monitor is essential, a WebCodecs/H.264 proxy canvas can play cached sections while native FFmpeg still processes originals.

Ranking is for the eventual editor, rather than the smallest standalone player:

| Rank | Architecture | Reason and decisive uncertainty |
| --- | --- | --- |
| 1 | Native FFmpeg + owned GPU compositor, native presentation | Maximum control over source codecs, exact frame selection, color, and preview/export parity. Highest custom scheduler/audio/compositor effort. Must pass the native surface and two-stream spike. |
| 2 | GStreamer + GES + D3D11 sink/compositor | Existing timeline playback/render pipeline and Windows GPU elements reduce infrastructure work. Verify that actual GES effects, transitions, and variable retiming keep acceptable performance and color behavior; larger runtime/plugin distribution. Can overtake rank 1 if its spike succeeds with much less code. |
| 3 | WebCodecs + WebGPU, primarily H.264 proxies | Easiest DOM integration and interactive GPU effects. Original HEVC is conditional; demux, scheduling, audio, and export equivalence still need engineering. Good proxy-oriented alternative. |
| 4 | libmpv embedded native player | Strong single-stream playback and precise seeking; poor foundation for an owned two-clip NLE compositor through its public render API. Best practical fallback with baked timeline sections. |
| 5 | Native Media Foundation | Useful native decode adapter; platform codec dependence and custom editing graph still remain. No documented 5.1K/5.3K guarantee in the HEVC decoder reference. |
| 6 | `<video>` alone / raw frames through ordinary Tauri IPC | Suitable for cached preview playback/thumbnails respectively; insufficient evidence for exact multitrack editing or sustained raw 4K transport. |

All ranking statements above are **UNVERIFIED judgments**, not benchmark results. Recommendations become adopted architecture only when the gates in §9 pass.

**VERIFIED (source)** means the cited primary specification, official documentation, or inspected source contains the stated fact. It does **not** mean AeroDirector ran that integration. **VERIFIED (machine)** means the local command executed successfully and the observation is reported in §8. **VERIFIED (arithmetic)** identifies a reproducible size calculation, not measured throughput. **UNVERIFIED** covers runtime compatibility, performance, engineering inference, and proposed pass criteria. Primary docs were retrieved on the research date. Moving source branches describe available mechanisms, not a guarantee about the installed proprietary WebView2 build.

## 2. Version snapshot

**VERIFIED (sources, as retrieved 2026-10-05):** registry versions below are stable versions, not assumed mutually compatible dependencies. The actual spike must record its complete lockfiles and binary hashes.

| Component | Observed version / pinned source | Evidence |
| --- | --- | --- |
| Tauri | stable crate **2.12.1**; repository latest release also includes a **3.0.0-alpha.4**, which is outside this task | [crates.io metadata](https://crates.io/api/v1/crates/tauri); [Tauri 2 runtime manifest](https://github.com/tauri-apps/tauri/blob/tauri-v2.12.1/crates/tauri-runtime-wry/Cargo.toml#L15) |
| Wry | **0.57.0**, also the dependency requested by that Tauri 2 manifest | [registry](https://crates.io/api/v1/crates/wry); inspected commit `cab3eace983007a16f132c14a34d0a220c707bea` |
| WebView2 runtime on this machine | **154.0.4258.53** installed directory | Local probe §8; no WebView2 instance was launched |
| WebView2 COM references consulted | SharedBuffer introduced in SDK **1.0.1661.34**; several legacy reference URLs currently resolve to SDK **1.0.4191.47** | [ICoreWebView2_17](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_17) |
| FFmpeg upstream | **9.0.2**, released 2026-09-18; machine binary **9.0.1** | [official releases](https://ffmpeg.org/download.html); local `ffmpeg.exe -version` |
| mpv | latest repository release **0.41.0**; stable render header inspected at `v0.41.0` | [release](https://github.com/mpv-player/mpv/releases/tag/v0.41.0); [render header](https://github.com/mpv-player/mpv/blob/v0.41.0/include/mpv/render.h) |
| Rust `libmpv2` | **6.0.0** | [registry](https://crates.io/api/v1/crates/libmpv2); [source/examples](https://github.com/kohsine/libmpv-rs) |
| `tauri-plugin-libmpv` | source manifest **0.3.2**, Tauri requirement **2.9.3**, MPL-2.0 | [pinned manifest](https://github.com/nini22P/tauri-plugin-libmpv/blob/5da4e044c276245dcfd8a279310e5106394a0679/Cargo.toml) |
| GStreamer | stable **1.28.7**, released 2026-09-07 | [official 1.28 release notes](https://gstreamer.freedesktop.org/releases/1.28/) |
| Rust GStreamer / GES bindings | **0.25.4** | [GStreamer registry](https://crates.io/api/v1/crates/gstreamer); [GES registry](https://crates.io/api/v1/crates/gstreamer-editing-services) |
| wgpu | stable crate **30.0.1**; Wry's inspected example uses **wgpu 23** | [wgpu registry](https://crates.io/api/v1/crates/wgpu); [Wry example dependency](https://github.com/tauri-apps/wry/blob/cab3eace983007a16f132c14a34d0a220c707bea/Cargo.toml#L212) |
| `ffmpeg-next` | **9.0.0**, maintenance-oriented wrapper | [versioned manifest](https://github.com/zmwangx/rust-ffmpeg/blob/v9.0.0/Cargo.toml); [README](https://github.com/zmwangx/rust-ffmpeg) |
| `rsmpeg` | **0.18.0+ffmpeg.8.0**, defaults to `ffmpeg8` | [pinned manifest](https://github.com/larksuite/rsmpeg/blob/b21fcfde8bb1ffdc179504e370e330385baa9819/Cargo.toml#L29) |
| `ffmpeg-sidecar` | **2.6.0** | [registry](https://crates.io/api/v1/crates/ffmpeg-sidecar); [source](https://github.com/nathanbabcock/ffmpeg-sidecar) |
| mp4box.js / npm `mp4box` | **2.4.1**, BSD-3-Clause | [npm metadata](https://registry.npmjs.org/mp4box/latest); [pinned source](https://github.com/gpac/mp4box.js/tree/1d70b6fecf4de89efe3074ccd0e793d61a48c00f) |
| web-demuxer | **4.0.0**, MIT main code plus LGPL FFmpeg-derived `lib/` | [npm metadata](https://registry.npmjs.org/web-demuxer/latest); [pinned README](https://github.com/bilibili/web-demuxer/blob/91721712b063bd65ac5963aa4e03e7eda4b17eff/README.md) |
| cargo-xwin | **0.23.1** | [registry](https://crates.io/api/v1/crates/cargo-xwin); [source](https://github.com/rust-cross/cargo-xwin) |
| WebCodecs specification | Working Draft **2026-09-21**; HEVC registration Draft Note **2026-06-08** | [WebCodecs](https://www.w3.org/TR/2026/WD-webcodecs-20260921/); [HEVC registration](https://www.w3.org/TR/2026/DNOTE-webcodecs-hevc-codec-registration-20260608/) |

**UNVERIFIED:** a registry version is not proof that the Windows linking, hardware contexts, or native library ABI work. In particular, do not combine rsmpeg's FFmpeg 8 bindings with FFmpeg 9 DLLs. Some READMEs lag their manifests: the inspected rsmpeg README names 6/7 while its manifest supports/defaults to 8; ffmpeg-next's README still mentions compatibility through 8 despite a published 9.0.0. Use manifests, versioned source, and a Windows compile/link/run gate.

## 3. WebView2: codecs, precision, rendering, and demux

### 3.1 What the Windows webview actually provides

**VERIFIED (source):** WebView2 embeds the Microsoft Edge/Chromium engine. Wry's Windows backend creates a window-associated `ICoreWebView2Controller` through `CreateCoreWebView2Controller[WithOptions]`; that is the ordinary HWND hosting path, not an application-owned CompositionController by default. [Microsoft overview](https://learn.microsoft.com/en-us/microsoft-edge/webview2/), [Wry Windows source, lines 393–431](https://github.com/tauri-apps/wry/blob/cab3eace983007a16f132c14a34d0a220c707bea/src/webview2/mod.rs#L393).

| Source format / workload | `<video>` | WebCodecs `VideoDecoder` | Evidence status |
| --- | --- | --- | --- |
| Ordinary H.264 8-bit 4:2:0 in MP4 | Supported Edge codec, hardware path with software fallback | Chromium supplies H.264 decoding; exact config must be probed in WebView2 | **VERIFIED source** for the mechanisms; **UNVERIFIED** for every resolution/profile on this runtime |
| HEVC Main, 8-bit | Conditional platform support | Conditional decoder/config availability; WebCodecs does not supply a codec itself | **VERIFIED source** for conditions; local playback **UNVERIFIED** |
| HEVC Main10, 10-bit 4:2:0 | Possible when the platform decoder supports it | Chromium native acceleration code handles HEVC Main10; this does not establish Edge's chosen path | **VERIFIED source** mechanism; exact WebView2 result **UNVERIFIED** |
| H.264 High10 / unusual 4:2:2, 4:4:4 | Do not promise support | Do not equate H.264 availability with every profile | **UNVERIFIED** target support; inspected Chromium D3D code explicitly excludes H.264 High10 |
| 4K at 50/60 fps | Depends on stream level, hardware, driver, and presentation | Same, plus application scheduling and GPU effects | **UNVERIFIED** sustained performance |
| 5.1K/5.3K or 100/120+ fps | No general WebView2 guarantee found | No guaranteed size/rate in the API | **UNVERIFIED**; measure each combination |

**VERIFIED (source):** Microsoft's current Edge troubleshooting article documents H.264 hardware paths and FFmpeg software fallback, and says HEVC requires a valid HEVC Video Extension plus a working platform decoder. It describes Edge's HEVC `MediaFoundationVideoDecoder` path and a possible extension license failure even when Chrome can decode the same media. Consequently, testing Chrome is insufficient evidence for WebView2. [Microsoft article, updated 2026-04-06](https://learn.microsoft.com/en-us/troubleshoot/microsoft-edge/development/video-playback-issues).

**VERIFIED (source):** upstream Chromium enables HEVC parser/hardware decoder support on supported platform builds, and its built-in FFmpeg video decoder currently reports only H.264 as supported. The D3D decoder distinguishes HEVC Main10 from 8-bit profiles. [media build options](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/media/media_options.gni), [FFmpeg fallback source, lines 119–122](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/media/filters/ffmpeg_video_decoder.cc), [D3D decoder source, lines 187–224](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/media/gpu/windows/d3d_video_decoder.cc).

**UNVERIFIED:** “all Windows WebView2 HEVC decoding is hardware-only” is too strong. Chromium's HEVC acceleration path does not imply a bundled software HEVC fallback, but Media Foundation's published HEVC reference describes hardware/software behavior. That reference is old (2021) and documents Main/Main10 with a maximum of 4096×2304. It neither proves current WebView2 software fallback nor current 5K limitations. Treat HEVC-without-hardware, HEVC-without-extension, and Main10-above-4K as explicit spike cases. [Microsoft HEVC decoder reference](https://learn.microsoft.com/en-us/windows/win32/medfound/h-265---hevc-video-decoder).

**VERIFIED (source):** WebCodecs requires no particular codec. Its config support check is not a sustained throughput benchmark, and `hardwareAcceleration` is a preference subject to implementation behavior. [WebCodecs Working Draft](https://www.w3.org/TR/2026/WD-webcodecs-20260921/).

**UNVERIFIED proposed probe:** run inside the packaged Tauri window, with its actual origin and runtime: `video.canPlayType()`, `navigator.mediaCapabilities.decodingInfo()` (including dimensions, bitrate, fps), and `VideoDecoder.isConfigSupported()` with the actual extracted codec configuration/description. Then decode and render real frames. Test `no-preference`, `prefer-hardware`, and `prefer-software`; record configuration acceptance, errors, observed decoder logs, adapter, frame timing, dropped frames, and color output. A returned `supported: true` or `powerEfficient: true` is preliminary evidence only. Record `window.isSecureContext`, runtime version, and `navigator.userAgent`.

### 3.2 Seeking and high frame rates

**VERIFIED (source):** HTML media seeking is time-oriented; `fastSeek()` may choose an approximate position. The standard does not expose an NLE-style decoded frame index selector. A `seeked` event alone does not prove which source frame was painted. [HTML media seeking specification](https://html.spec.whatwg.org/multipage/media.html#seeking).

**UNVERIFIED engineering judgment:** `<video>.currentTime` plus `requestVideoFrameCallback()` can be adequate for cached previews, but must not be the authority for frame-accurate edits. Exact selection needs indexed samples/PTS and an application frame policy. Time precision alone does not resolve long GOPs, B-frame reorder, MP4 edit lists, variable frame rate, or stale output after rapid seeks.

**UNVERIFIED implementation proposal:** WebCodecs can support exact frame selection if AeroDirector demuxes to a preceding valid random access point, resets the decoder as required, sends packets in decode order with presentation timestamps, decodes forward, and chooses the frame whose interval contains the requested source time. Use a seek-generation token to discard obsolete callbacks and close discarded frames. `flush()` is not a substitute for this selection/index logic. The application must schedule presentation and audio itself.

**UNVERIFIED:** 100+ fps decoding need not mean 100+ fps display. A 60 Hz monitor cannot visibly show every frame of a 120 fps source at 1×. The meaningful editor test is accurate source-frame selection and correctly sampled playback at the project rate (including 120→30 fps slow motion), plus a separate decode-throughput test. Test genuine high-rate source bitstreams rather than assuming lower-rate success scales linearly.

### 3.3 VideoFrame, canvas, WebGPU, and color

**VERIFIED (source):** `VideoFrame` can be drawn with canvas `drawImage()` and uploaded to WebGL. Frames can be transferred between workers; `OffscreenCanvas` can move rendering away from React's main thread. Applications must close frames they no longer need. [Chrome's WebCodecs guide](https://developer.chrome.com/docs/web-platform/best-practices/webcodecs).

**VERIFIED (source):** WebGPU accepts `VideoFrame` through `importExternalTexture()`, allowing shaders for color, LUTs, transforms, and transitions. A texture imported from a frame has a lifetime tied to that frame; color conversions are part of the external-image interfaces. [Chrome 113 implementation announcement](https://developer.chrome.com/blog/new-in-webgpu-113), [GPUWeb external texture specification](https://gpuweb.github.io/gpuweb/#external-texture).

**VERIFIED (source existence, not this machine):** the WebView2Feedback repository contains a reproducible report that the WebGPU sample runs in Windows WebView2, while the Xbox host lacks an adapter. This is actual host-specific evidence, rather than an assumption from Chrome feature tables. It is not a universal support contract. [Windows/Xbox issue #4150](https://github.com/MicrosoftEdge/WebView2Feedback/issues/4150).

**UNVERIFIED on this machine:** `navigator.gpu`, successful `requestAdapter()`/`requestDevice()`, external texture import, actual adapter choice, and limits. Probe these in the release application; browser API presence can coexist with a null adapter, GPU blocklisting, restricted device access, or device loss. Do not ship an architecture requiring unsafe experimental browser flags.

**UNVERIFIED engineering risk:** decoding Main10 does not prove that a canvas/LUT path preserves its precision or correctly interprets D-Log M, HLG, limited range, chroma siting, or transfer functions. Normal canvas paths can introduce conversion/quantization. Explicitly define YUV→RGB, range normalization, input transfer, working space, LUT domain/interpolation/order, tone mapping, and output transfer. Use floating point intermediate targets where appropriate and validate known ramps/charts. Start with a documented SDR Rec.709 preview; gate HDR monitor output separately. Avoid baking a creative/display LUT into the only editing proxy, because that prevents faithful later color edits.

### 3.4 JS demuxing: cost and bounded memory

**VERIFIED (source):** mp4box.js supports incremental `appendBuffer()` with byte offsets, sample extraction, seeking to a previous random access point, and `releaseUsedSamples()`. Its default extraction batch is 1000 samples; that default is inappropriate for low-latency frame delivery without adjustment. [pinned README/API](https://github.com/gpac/mp4box.js/blob/1d70b6fecf4de89efe3074ccd0e793d61a48c00f/README.md#L201).

**UNVERIFIED proposal:** for the DJI MP4/MOV subset, try mp4box first in a worker with indexed/range reads, bounded compressed-data cache, and smaller batches. Correctly handle `moov` at the end, edit lists, DTS/CTS, `avcC`/`hvcC`, rotation, fragmented files, and malformed metadata. Do not read a multigigabyte source with `file.arrayBuffer()` in one operation. MOV variants need fixtures; “ISO BMFF parser” does not establish all QuickTime compatibility.

**VERIFIED (source):** web-demuxer 4.0.0 uses a WASM worker and supports more containers. Its README reports **1131 kB** full WASM and **493 kB** mini WASM, offers File/URL input, packet/chunk stream APIs, and seeking. It separately identifies LGPL FFmpeg-derived code under `lib/`. [pinned README](https://github.com/bilibili/web-demuxer/blob/91721712b063bd65ac5963aa4e03e7eda4b17eff/README.md).

**UNVERIFIED:** no reliable primary benchmark was found establishing demux CPU time, JS↔WASM copy overhead, peak memory, or large-file seeking for AeroDirector's fixtures. The numbers above are reported module sizes, not startup time or compressed download size. `seek()` returning a chunk is not proof of a correctly decoded arbitrary target frame. Verify real incremental reads and retention behavior, not just the existence of a streaming API.

**VERIFIED (arithmetic):** 150 Mb/s compressed video is 18.75 MB/s, far below raw RGBA traffic. **UNVERIFIED inference:** a bounded demuxer is likely cheaper than raw pixel transport, but parse/index costs, redundant copies, and retained samples can still cause UI/memory problems. The spike budget is demux overhead ≤10% of total playback CPU, main-thread long tasks ≤50 ms, and retained compressed buffers ≤128 MiB per active clip after startup; these are proposed criteria, not measured performance.

## 4. Native engines and the Tauri window

### 4.1 libmpv: distinguish embedding from the render API

**VERIFIED (source):** mpv can embed using `--wid`; on Windows this is a parent HWND integration. It supports high-resolution seeking, exact seek commands, frame stepping, hardware decode selection, LUT/shader processing, and native video outputs including D3D11-capable paths. Those are player mechanisms, not a deterministic NLE graph. [mpv manual](https://mpv.io/manual/master/), [Windows parenting source](https://github.com/mpv-player/mpv/blob/v0.41.0/video/out/w32_common.c).

**VERIFIED (source):** mpv 0.41.0's public `mpv_render_context` API lists **OpenGL** and **software** rendering. The OpenGL target is an FBO, not a supplied D3D11/wgpu texture. Its software renderer is explicitly described as slow and CPU-based. Rendering thread/callback rules must be honored to avoid deadlocks. [versioned render header, lines 28–82, 128–145, 467–470](https://github.com/mpv-player/mpv/blob/v0.41.0/include/mpv/render.h).

**UNVERIFIED:** “libmpv render API → D3D11 texture → wgpu” is not an out-of-the-box supported path established by these sources. `vo=gpu-next` using native graphics APIs does not add those APIs to the public render interface. An OpenGL FBO bridge would need explicit GL/D3D resource interop, synchronization, compatible devices, and measured overhead; independent mpv instances also have independent timing. Do not base an NLE roadmap on that assumption.

**VERIFIED (source):** Rust `libmpv2` provides events and an OpenGL rendering example. Older `libmpv`/`mpv` crates have much older published versions (2.0.1 in 2020 and 0.2.3 in 2017 respectively). Favor inspecting `libmpv2` 6.0.0 or a narrow versioned FFI boundary rather than picking by crate name alone. [current binding repository](https://github.com/kohsine/libmpv-rs), [old libmpv metadata](https://crates.io/api/v1/crates/libmpv), [old mpv metadata](https://crates.io/api/v1/crates/mpv).

### 4.2 Who has implemented native graphics/video beneath a webview?

**VERIFIED (source code), with limited scope:**

| Example | What was actually inspected | What remains UNVERIFIED |
| --- | --- | --- |
| `nini22P/tauri-plugin-libmpv` 0.3.2 | README requires Tauri window and page transparency. `src/desktop.rs` extracts the Tauri window handle, adds `wid`, and adjusts mpv video margin ratios. It dynamically loads a wrapper DLL and libmpv. | Successful execution on this machine, DPI accuracy, drag/resize artifacts, native/DOM overlap, long sessions, editor timeline parity. This is source evidence of an implementation, not a certified production NLE. |
| `nini22P/tauri-plugin-mpv` | Process-based mpv controlled by JSON IPC, with transparency and video margin APIs. | Same UI/composition risks; process recovery and packaged pipe/path behavior. |
| Wry `examples/wgpu.rs` | Native wgpu surface plus transparent child webview; Windows example disables child clipping and handles native surface resize. | Video decoding, full editor integration, monitor DPI changes, performance under continuous playback. The example uses wgpu 23, not current 30.0.1. |

Sources: [libmpv README](https://github.com/nini22P/tauri-plugin-libmpv/blob/5da4e044c276245dcfd8a279310e5106394a0679/README.md), [handle extraction, lines 101–114](https://github.com/nini22P/tauri-plugin-libmpv/blob/5da4e044c276245dcfd8a279310e5106394a0679/src/desktop.rs#L101), [margin API, line 330](https://github.com/nini22P/tauri-plugin-libmpv/blob/5da4e044c276245dcfd8a279310e5106394a0679/src/desktop.rs#L330), [process plugin](https://github.com/nini22P/tauri-plugin-mpv), [Wry example, lines 161–190](https://github.com/tauri-apps/wry/blob/cab3eace983007a16f132c14a34d0a220c707bea/examples/wgpu.rs#L161).

**UNVERIFIED:** no inspected example establishes all of “Tauri 2 + native Main10 multi-clip GPU compositor + seamless overlapping HTML + 4K60 + mixed-DPI + final-render parity.” A screenshot or player README is insufficient evidence for that full contract.

### 4.3 Composition choices and airspace

**VERIFIED (source):** WebView2 offers a CompositionController with `RootVisualTarget` attached to a DirectComposition/Windows Composition visual, plus input-forwarding APIs. Microsoft also documents the HWND airspace problem and a WPF composition-based control; that WPF control is not a Tauri plugin. [RootVisualTarget contract](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2compositioncontroller.rootvisualtarget), [Microsoft airspace design](https://github.com/MicrosoftEdge/WebView2Feedback/blob/main/specs/WPF_WebView2CompositionControl.md).

**UNVERIFIED engineering proposals:**

1. **Opaque native child preview region, UI arranged around it:** least dependence on transparency. HTML and native HWND z-order are separate; CSS `z-index` cannot reliably place a DOM menu over an independently raised native child. Render monitor overlays in the native compositor, or hide/reposition the native surface when an overlapping modal opens.
2. **Native video beneath transparent WebView2:** demonstrated as a mechanism by the sources above; requires a transparent hole in otherwise opaque UI. Geometry, clipping, focus, hit testing, and whole-window transparency must be tested. Transparent pixels do not automatically pass mouse input to native controls.
3. **Owned DirectComposition visual tree plus composition-hosted WebView2:** attractive for ordering native video and HTML, but Wry's default controller is not this architecture. Expect a custom host integration and input handling, potentially a Wry change; do not promise it as a configuration flag.
4. **Separate owned native preview window:** reliable escape hatch for composition complexity; test ownership, focus, minimizing, docking/fullscreen, and multiple monitors. A native window underneath a separate transparent top-level UI needs coordinated movement and z-order, so it is less simple than a separate visible monitor window.
5. **Native texture inside browser WebGPU:** no general documented WebView2 API was found that imports an arbitrary host D3D texture handle into page WebGPU. CPU SharedBuffer is a different mechanism (§5). Treat native GPU texture sharing into the browser as UNVERIFIED.

**UNVERIFIED proposed geometry contract:** React reports the monitor rectangle; the Windows UI thread applies physical-pixel bounds to the native surface with a generation number. Convert CSS/client coordinates using the current WebView2 scale/zoom and native per-monitor DPI; do not double-apply `devicePixelRatio`. Recompute on native resize, DPI change, WebView zoom, panel layout, and monitor move. Keep decode/render off the UI thread. Gate zero-sized minimized surfaces and hold frame resources until GPU use completes.

### 4.4 Native FFmpeg decode and Rust wrappers

**VERIFIED (source):** FFmpeg's D3D11 hardware context exposes an `ID3D11Device`, device/video contexts, locks, texture flags, and per-frame `ID3D11Texture2D` plus array index. These are concrete native resources an application can retain/use; a hardware surface is not an RGB byte slice. [FFmpeg 9.0.2 D3D11 context header](https://github.com/FFmpeg/FFmpeg/blob/n9.0.2/libavutil/hwcontext_d3d11va.h).

**UNVERIFIED preferred path:** create a compatible same-adapter D3D11 device for decode and compositor; handle NV12/P010 planes, pitch, array slice, frame lifetime, and synchronization. Decoder surfaces may need a GPU copy to shader-readable textures. Avoid calling that “zero copy” unless traced. Present to the native preview HWND/swapchain; compose LUTs, transforms, transitions, and monitor overlays there. Software decoded frames can be uploaded through bounded staging textures as a fallback.

**VERIFIED (source):** wgpu's Windows Direct3D backend is **D3D12**, not D3D11. Its lower-level HAL interfaces are backend-specific. [wgpu HAL backend manifest](https://github.com/gfx-rs/wgpu/blob/trunk/wgpu-hal/Cargo.toml), [DX12 device implementation](https://github.com/gfx-rs/wgpu/blob/trunk/wgpu-hal/src/dx12/device.rs).

**UNVERIFIED:** D3D11VA → wgpu requires a D3D11/D3D12 shared-resource bridge or another explicit transfer path. Planes, resource flags, fences, decoder texture arrays, ownership, and hybrid adapters are separate engineering tasks. NVDEC/CUDA → graphics introduces another interop boundary. Evaluate FFmpeg's D3D12VA path only against the actual target FFmpeg/wrapper/driver combination. Keeping a D3D11 compositor initially can remove an unnecessary API bridge for a Windows-first product.

**VERIFIED (source) / UNVERIFIED suitability:** `ffmpeg-next` is a higher-level wrapper with raw bindings access and maintenance-focused policy; `rsmpeg` exposes more FFmpeg internals through a thin wrapper; `ffmpeg-sidecar` wraps a separate CLI with byte streams and parsed progress. [ffmpeg-next](https://github.com/zmwangx/rust-ffmpeg), [rsmpeg](https://github.com/larksuite/rsmpeg), [sidecar](https://github.com/nathanbabcock/ffmpeg-sidecar).

**UNVERIFIED judgment:** use linking/FFI for decode texture control and frame scheduling. A CLI sidecar is excellent for proxies, thumbnails, analysis, cached sections, and ordinary exports, but its rawvideo stdout does not preserve in-process hardware texture sharing. Restarting FFmpeg per scrub request is unlikely to meet responsive seek criteria. A purpose-built engine worker can eventually share native GPU resources with the host, but stock `ffmpeg-sidecar` does not establish that bridge.

### 4.5 GStreamer/GES, Media Foundation, and other candidates

**VERIFIED (source):** GStreamer `d3d11h265dec` outputs NV12/P010 D3D11 memory; `d3d11videosink` implements `GstVideoOverlay`, allowing native window integration; `d3d11compositor` combines streams on D3D11. Advertised sink caps are not decoder hardware limits. [HEVC decoder](https://gstreamer.freedesktop.org/documentation/d3d11/d3d11h265dec.html), [video sink](https://gstreamer.freedesktop.org/documentation/d3d11/d3d11videosink.html), [compositor](https://gstreamer.freedesktop.org/documentation/d3d11/d3d11compositor.html).

**VERIFIED (source):** `GESPipeline` connects the same `GESTimeline` to playback sinks or encoding/muxing via different pipeline modes. This is the strongest inspected existing abstraction for preview/final sharing. [GESPipeline contract](https://gstreamer.freedesktop.org/documentation/gst-editing-services/gespipeline.html), [timeline constraints](https://gstreamer.freedesktop.org/documentation/gst-editing-services/gestimeline.html).

**UNVERIFIED risks:** GES may negotiate system-memory formats through selected effects or transitions; a GPU sink alone does not make the entire graph GPU-resident. Speed ramps, custom color, audio retiming, reverse, and future shaders need dedicated elements/tests. Trace negotiated caps and resource transfers for the actual timeline. Windows plugin discovery, dependencies, and all bundled plugin licenses increase packaging work. The framework's LGPL status does not establish every plugin's license. [GStreamer licensing advisory](https://gstreamer.freedesktop.org/documentation/application-development/appendix/licensing.html).

**VERIFIED (source):** Media Foundation supports D3D11 decode through its DXGI device manager and native surfaces. The native HEVC reference covers Main/Main10 but documents a 4096×2304 maximum; see its age caveat in §3. [MF D3D11 integration](https://learn.microsoft.com/en-us/windows/win32/medfound/supporting-direct3d-11-video-decoding-in-media-foundation).

**UNVERIFIED judgment:** native MF can be a useful decode/encode adapter with low OS packaging overhead, but it does not solve AeroDirector's timeline, color graph, or HEVC extension/5K coverage by itself. libplacebo, SDL, and wgpu are rendering/presentation building blocks rather than complete timeline engines. A Qt/native shell is a possible escape route if Tauri surface composition fails, but changing shells does not remove decode, scheduling, or render-parity work. These additional routes were not benchmarked here.

## 5. Feeding Rust frames into the webview

### 5.1 Uncompressed bandwidth floor

**VERIFIED (arithmetic):** decimal MB/s, excluding stride alignment, metadata, copies, GPU upload, and double buffering. NV12/I420 is 1.5 bytes/pixel; P010 4:2:0 uses 3 bytes/pixel; RGBA8 uses 4. Required data rate is width × height × bytes/pixel × fps.

| Resolution/rate | NV12 MB/s | P010 MB/s | RGBA8 MB/s |
| --- | ---: | ---: | ---: |
| 1920×1080 at 30 fps | 93.31 | 186.62 | 248.83 |
| 1920×1080 at 60 fps | 186.62 | 373.25 | 497.66 |
| 3840×2160 at 30 fps | 373.25 | 746.50 | 995.33 |
| 3840×2160 at 60 fps | 746.50 | 1492.99 | 1990.66 |

**VERIFIED (arithmetic):** one 4K RGBA8 frame is 33.18 MB; three buffers are 99.53 MB before browser/GPU copies. Base64 alone increases payload size by approximately one third. These sizes rule out treating per-frame JSON messages as cheap control messages; they do not prove a particular machine cannot move that volume.

### 5.2 Transport options

| Route | VERIFIED mechanism | UNVERIFIED feasibility / recommendation |
| --- | --- | --- |
| Tauri events/invokes carrying JSON/base64 | Message transport exists | Avoid for continuous pixels. Use for play/pause, timeline edits, progress, and bounded status events. |
| Custom protocol / HTTP range responses | Native code can answer binary requests; media can remain compressed | Good for source/proxy/range reads and encoded preview chunks. A custom protocol is not shared GPU memory; per-frame raw responses can incur allocation/copy/upload costs. Measure response/range handling in release builds. |
| Native mapped memory between engine worker and Rust host | OS process sharing is possible | Does not automatically make that memory visible to JavaScript. Needs an explicit browser bridge. |
| WebView2 `SharedBuffer` | OS file mapping exposed to page as `ArrayBuffer` | Best documented CPU-byte bridge if required. Still needs decode readback or CPU pixels plus GPU upload in the browser. No guaranteed video throughput published in inspected docs. |
| Host D3D texture directly imported into page WebGPU | No general API verified | Reject as an assumed design dependency. |

**VERIFIED (source):** `ICoreWebView2Environment12::CreateSharedBuffer` plus `ICoreWebView2_17::PostSharedBufferToScript` produces a `sharedbufferreceived` event and an ArrayBuffer view. Shared buffers are CPU mappings, not GPU texture handles. Views must be released; mutable access and lifetime are explicit. [environment API](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2environment12), [posting API](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_17), [JavaScript release/event API](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/javascript/webview).

**VERIFIED (source):** Tauri exposes platform webview access with `with_webview`, which is a route to a Windows-specific COM extension rather than portable browser API code. [Tauri webview API](https://docs.rs/tauri/2.12.1/tauri/webview/struct.Webview.html#method.with_webview).

**UNVERIFIED proposal:** implement a fixed 3-slot SharedBuffer ring, initially posted once, with frame generation, PTS, dimensions/stride/format, sequence numbers, and explicit acknowledgement. Never overwrite a slot until its browser/GPU use is complete; an ArrayBuffer existing does not provide automatic synchronization. Query COM interfaces at runtime, handle renderer restart/navigation, and recreate/release mappings. Raw WebView2 buffers are not equivalent to transferable JavaScript `SharedArrayBuffer` semantics; do not assume worker transfer or atomics solve native ownership.

**UNVERIFIED throughput judgment:** 1080p30 could be practical with carefully bounded SharedBuffer uploads on this hardware, but has not been measured. Raw 4K30/60 is a poor default because GPU→CPU readback, shared mapping, conversion, and CPU→browser-GPU upload add work and latency. Test both 1080p30 and 4K30 if this route is adopted. Prefer native GPU presentation or compressed H.264 proxy/chunk delivery into browser decoding.

## 6. Timeline compositor and final-render parity

### 6.1 What can be genuinely shared?

**UNVERIFIED recommended design:** a versioned, validated render IR owns rational project time, source PTS mapping, half-open clip intervals, effects and parameters, normalized transform coordinates, color definitions, transition easing, speed curves, audio behavior, and deterministic random seeds. React is the editor for this state, not the rendering authority. Each request carries a project revision and seek generation.

```mermaid
flowchart LR
  UI[React timeline edits] --> IR[Validated versioned render graph]
  IR --> S[Shared frame and audio scheduler]
  S --> D[FFmpeg native decode: originals or mapped proxies]
  D --> C[Owned GPU compositor and color pipeline]
  C --> P[Native preview surface]
  C --> E[Offscreen frames to FFmpeg encode and mux]
```

**UNVERIFIED engineering proposal:** preview and export call the **same effect implementations and time mapping**, not merely similarly named settings. Preview uses proxy inputs/lower render dimensions; final uses originals/full dimensions and a clock stepped by output frame index. This requires an offscreen compositor-to-encoder interface, not just the ordinary FFmpeg executable. An engine can link FFmpeg for IO while using an owned compositor, or expose a deliberately specified frame stream to an encoder sidecar. Export readback/transfer overhead must be measured separately.

**VERIFIED (source):** GES offers a concrete existing alternative: one timeline and pipeline switched between preview and render modes. It still requires verifying plugin/effect implementation and negotiated formats. [GESPipeline](https://gstreamer.freedesktop.org/documentation/gst-editing-services/gespipeline.html).

**UNVERIFIED warning about equivalence:** using a WebGPU shader for preview and FFmpeg `lut3d`/`xfade`/`setpts` for export shares **semantics/IR**, not the exact executable graph. Different interpolation, gamma, scaling, frame sampling, precision, and audio filters can diverge. Similarly, mpv color controls are not automatically equivalent to FFmpeg filters.

### 6.2 Safe divergence if final rendering stays a canonical FFmpeg graph

**UNVERIFIED proposed contract:**

1. Compile a single IR to FFmpeg and to the preview backend; version both compilers and each effect's mathematical definition. Reject unsupported nodes instead of silently approximating export.
2. Limit live preview to the tested subset: cut, crossfade, transform, fixed/scheduled speed, exposure/saturation, and a specified `.cube` LUT interpolation. Label approximate previews explicitly.
3. For effects outside that subset, render revision-keyed cached sections using the canonical FFmpeg plan, then play them. Cancel stale jobs and never display an old revision as current.
4. Generate color-correct reference frames from the canonical pipeline. Compare the live engine before lossy encoding using original inputs at identical output size/time. Proxy-vs-original compression differences are assessed separately.
5. Cache keys include graph/revision, source identity, proxy mapping, output dimensions, color/effect versions, render-engine/binary version, and deterministic seeds. Export never substitutes low-resolution editing proxies for originals.

**VERIFIED (source):** FFmpeg provides `xfade`, `lut3d`, `setpts`, and audio timing filters, with format/timebase constraints and implementation-specific behavior. Their existence does not establish interactive graph recompilation or arbitrary speed curves at 4K60. [official filter documentation](https://ffmpeg.org/ffmpeg-filters.html).

### 6.3 Scheduling, speed ramps, proxies, and audio

**UNVERIFIED proposed implementation:** crossfades require two decoders active simultaneously and a compositor at the project time. Maintain bounded decode-ahead and frame queues. Reserve capacity for the incoming clip and throttle proxy/export jobs while editing. A single playing mpv instance and two `<video>` elements with independent wall clocks do not provide this scheduler automatically.

For a ramp, define source time as `source_start + integral(speed(project_time))`; use a specified piecewise curve and sampling policy. Constant `setpts` is not an arbitrary time-varying retiming algorithm. Decide whether initial ramps use nearest/hold frame selection; defer optical flow and reverse if not proved. Audio needs the same mapping and an explicit pitch-preservation/mute policy. Use an audio device/monotonic clock as playback authority and export by rational sample/frame count. These are **UNVERIFIED design choices**, requiring the tests below.

**UNVERIFIED proxy policy:** preserve presentation timing and carry an explicit source↔proxy map; do not assume frame number equality after transcode/VFR normalization. Offer 540p/720p/1080p and Proxy Off. Short GOP H.264 with verified encoder behavior is a useful compatibility baseline; all-intra proxies trade disk size for easier seeks. Preserve ungraded color data/metadata to the extent of the chosen format, or clearly label an 8-bit SDR proxy as approximate and make original/reference color checks available. Probe software encoder availability/licensing before adopting H.264 as the universal proxy fallback (§7).

## 7. FFmpeg Windows acceleration, probing, and redistribution

### 7.1 Hardware routes

**VERIFIED (sources):** FFmpeg exposes hardware device/decode paths and encoders independently; compiled-in entries do not prove runtime device availability. NVIDIA documents `-hwaccel cuda -hwaccel_output_format cuda` and NVENC routes. Current FFmpeg docs describe device initialization and hardware acceleration controls. [FFmpeg options](https://ffmpeg.org/ffmpeg.html), [NVIDIA Video Codec SDK 13.1 FFmpeg guide](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/index.html).

| Vendor/path | Decode | Encode | UNVERIFIED implementation constraints |
| --- | --- | --- | --- |
| NVIDIA | NVDEC via CUDA/FFmpeg; D3D11VA/D3D12VA can use NVIDIA decode hardware | `h264_nvenc`, `hevc_nvenc`, possibly `av1_nvenc` | Per-generation profile/dimensions, driver/API version, concurrent sessions, graphics interop. CUDA/NVDEC and NVENC are distinct from CUDA graphics processing. |
| Intel | QSV/oneVPL; D3D11VA/D3D12VA where supported | `h264_qsv`, `hevc_qsv`, possible AV1 on capable models | Select the actual Intel adapter/device and matching runtime. A disabled iGPU cannot be assumed available. |
| AMD | D3D11VA/D3D12VA; available FFmpeg AMF paths depend on build/runtime | `h264_amf`, `hevc_amf`, possible AV1 on capable models | AMF runtime/driver and GPU generation; entry in `-encoders` is insufficient. |
| Software | Native H.264/HEVC decoders where included in the build | Chosen and licensed software encoder | LGPL native decode availability does not imply an LGPL high-quality software H.264/HEVC encoder. |

### 7.2 Reliable capability discovery

**UNVERIFIED proposed algorithm, based on the mechanisms above:**

1. Inventory actual adapter IDs/LUIDs, OS and driver versions; get FFmpeg binary SHA-256, `-version`, `-buildconf`, `-hwaccels`, `-encoders`, and relevant `-h encoder=...` options. Treat this as a candidate set.
2. For each candidate/profile actually needed, execute a bounded real encode, not merely list options or initialize a device. Start with 720p30 H.264 8-bit and HEVC Main10; then test the intended export dimensions/rate/options. Confirm packets, exit code, completion, and timeout handling.
3. Encode to memory or a temporary test artifact in the future spike; ffprobe and decode it to verify codec, bit depth, dimensions, frame count/PTS, and muxing. Null-muxer success alone proves encoder execution, not output-file correctness.
4. Test decode with representative real compressed fixtures. Log selected hardware pixel format/device and actual decoded frames; reject silent software fallback when marking a hardware route validated.
5. Exercise decode→selected effects→encode as a separate capability. Hardware decode and encode success separately do not prove the intermediate filters stay on GPU or support the same formats.
6. Save results by binary hash, driver, adapter, OS, codec/profile/bit depth, size/rate, and relevant options. Revalidate after changes/failure. For browser capabilities also key by WebView2 runtime and HEVC extension state. Keep unknown distinct from failed.
7. Validate once in the background/at first use, apply a deadline (proposed 10 seconds per small probe after warmup), and degrade to the confirmed software/proxy route. Show validated capabilities in Settings → Video Engine. Never infer HEVC Main10 or 5K encode from a successful H.264 test.

**VERIFIED (machine):** §8 demonstrates this distinction: the installed binary lists AMF encoders, yet both test encodes fail; NVENC/QSV execute successfully. D3D11VA/CUDA/QSV decode tests also produce hardware frames, but only at the smoke-test size.

### 7.3 Licensing and bundling

**VERIFIED (source):** FFmpeg defaults to LGPL 2.1-or-later, with optional GPL components changing the FFmpeg build's license. Its published linking checklist recommends no `--enable-gpl`/`--enable-nonfree`, dynamic DLL linking, corresponding source/build information, notices, and preservation of user rights. [FFmpeg licensing page](https://ffmpeg.org/legal.html).

**VERIFIED (source):** FFmpeg 9.0.2's configure logic identifies libx264/libx265 as GPL options, cuda-nvcc/cuda-sdk as nonfree hardware build options, and a nonfree build as unredistributable. **Version-sensitive correction:** `libnpp` has been removed in that source; its old configure flag warns and does nothing. Old CUDA/NPP build tutorials should not determine a 9.x distribution recipe. NVENC's ordinary runtime dependency is `ffnvcodec` plus dynamic loading, rather than a blanket requirement to mark every GPU-capable build nonfree. [versioned configure source](https://github.com/FFmpeg/FFmpeg/blob/n9.0.2/configure).

**UNVERIFIED redistribution proposal:** build and hash a minimal redistributable FFmpeg artifact with the chosen decoders, demuxers, filters, GPU runtime interfaces, and audited dependencies. GPU support can exist in an LGPL build, but every linked library and build switch must be checked. Do not copy a vendor guide's `--enable-nonfree` command into the shipping build. Proprietary driver libraries are runtime dependencies and do not themselves prove the FFmpeg artifact is nonfree.

**VERIFIED (source):** mpv defaults to GPLv2-or-later and can be built in an LGPL mode with `-Dgpl=false`, excluding GPL-only parts. The project explicitly warns that the switch alone is not a license grant and dependencies such as a GPL FFmpeg can change the result. [mpv copyright/license details](https://github.com/mpv-player/mpv/blob/v0.41.0/Copyright). The Tauri libmpv plugin's own MPL license is separate from the wrapper DLL, mpv, FFmpeg, and other bundled artifacts.

**UNVERIFIED legal conclusion for the final product:** sidecar process separation can simplify coupling, but does not erase the distributed FFmpeg binary's GPL/LGPL/source obligations or automatically settle whether a tightly coupled combined application is a derivative work. Linking a GPL libmpv/FFmpeg directly raises a different distribution question from spawning an independent CLI. Match the intended product license and exact integration. Codec patent obligations are separate from open-source licensing; no final jurisdiction-specific determination was made here.

**UNVERIFIED software fallback decision:** if a proprietary/LGPL-compatible distribution cannot include x264/x265, select and test another valid H.264 encoder route (for example MF/OpenH264 subject to their actual codec/license constraints), or provide an alternative proxy/export codec. The built-in software HEVC decoder does not require x265; x265 is an encoder. “Always software FFmpeg” in the brief still requires a concretely available, licensed output encoder, rather than a promise based on GPU absence.

**VERIFIED (source):** Tauri bundles sidecars via `bundle.externalBin` and target-triple filenames. For Windows x64, development artifacts use names such as `ffmpeg-x86_64-pc-windows-msvc.exe`, with runtime naming handled by bundling. DLL resources for linked libraries are a different packaging route. [Tauri sidecar documentation](https://v2.tauri.app/develop/sidecar/).

**UNVERIFIED recommendation:** pin FFmpeg/ffprobe sidecars for background tasks/export while a native preview library is separately versioned. Resolve explicit bundled paths, never depend on user PATH or silently auto-download a new build in production. Keep source archives, patches, configure/build manifests, dependency notices, hashes, and replaceable LGPL DLLs with the release evidence. The currently installed Gyan build is **VERIFIED machine GPL-enabled** (`--enable-gpl --enable-version3 --enable-static`); it is useful for development probes, not an assumed LGPL shipping artifact.

## 8. Windows development from WSL and machine observations

### 8.1 Supported build/debug workflow

**VERIFIED (source):** Windows Tauri development requires MSVC C++ build tools/Windows SDK, WebView2, and a Windows Rust MSVC toolchain; Node is needed for the chosen React/Vite frontend. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

**UNVERIFIED recommended workflow:** author/research from WSL if desired, but run native Windows `node.exe`/package manager, `cargo.exe` targeting `x86_64-pc-windows-msvc`, and the native application for preview tests. Use a Windows developer environment or CI runner for linked multimedia builds, installers, and signing. WSL can invoke PowerShell with explicit Windows working-directory/path conversion; WSL's GUI Linux build uses a different webview and is not a Windows playback validation. Do not mix Linux and Windows `node_modules` or Cargo `target` directories.

**VERIFIED (source):** Tauri documents Windows MSVC cross-compilation with cargo-xwin, LLVM/LLD/resource tools, Windows SDK acquisition, and NSIS. It describes this route as less tested and a last resort compared with Windows/CI. Its documented command is:

```sh
npm run tauri build -- --runner cargo-xwin --target x86_64-pc-windows-msvc
```

[Tauri Windows cross-compilation guide](https://v2.tauri.app/distribute/windows-installer/), [cargo-xwin tool](https://github.com/rust-cross/cargo-xwin).

**UNVERIFIED:** adding FFmpeg/mpv/GStreamer introduces native headers, import libraries, DLLs, and build scripts that cargo-xwin does not automatically solve. Cross-compiling the shell says nothing about D3D interop, runtime DLL discovery, or GPU debug correctness. Use cross-compilation only after the native Windows path is green; execute its produced binary on Windows.

**VERIFIED (source):** Microsoft recommends keeping files on the filesystem of the tools performing the build. Linux tool builds generally perform better on WSL storage; Windows tools should use Windows files. [WSL filesystem guidance](https://learn.microsoft.com/en-us/windows/wsl/filesystems), [interop guidance](https://learn.microsoft.com/en-us/windows/dev-environment/wsl-interop).

**UNVERIFIED project-specific recommendation:** the current `/mnt/c/.../Nextcloud/...` location is reasonable for Windows-native tooling, but Linux npm/Cargo builds there can incur filesystem translation costs. Nextcloud synchronization can also contend with large dependency/build/cache trees; this was not measured. Prefer a local Windows working checkout for native builds and an independent WSL checkout for Linux work, synchronized through Git. Keep proxies, exports, dependency trees, and build artifacts outside synchronized project storage where possible. Do not move or restructure this repository during this research task.

**VERIFIED (source) / UNVERIFIED setup:** Tauri documents VS Code Rust debugging and webview DevTools. Use a Windows debugger for the Windows process, WebView2 DevTools for React/WebCodecs, and appropriate GPU tracing tools for copies/latency. The machine's native debugging tools were not established as installed. [Tauri VS Code debugging](https://v2.tauri.app/develop/debug/vscode/).

### 8.2 Packaging, bootstrap, and signing readiness

**VERIFIED (source):** Tauri creates NSIS setup EXEs and WiX v3 MSI installers; MSI creation requires Windows. Its installer guide offers WebView2 downloaded bootstrapper, embedded bootstrapper, offline installer, fixed runtime, or skipping installation, and minimum-runtime configuration. A fixed runtime must be serviced by the application distributor. [Tauri installer reference](https://v2.tauri.app/distribute/windows-installer/), [Microsoft runtime distribution](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution).

**UNVERIFIED recommendation:** use Evergreen WebView2 with an explicit minimum tested runtime; online bootstrap by default plus an offline installation route if offline use is required. Include an actual startup/version check and diagnostics. HEVC Video Extensions are **separate** from WebView2 distribution; a WebView2 bootstrap does not provision or validate HEVC licensing. Cache/retest browser capabilities after runtime updates.

**VERIFIED (source):** Tauri supports Windows signing integration and a custom signing command; its current guide warns that EV certificates no longer receive instant SmartScreen reputation. Signature validity does not guarantee no SmartScreen warning on a new release. [Tauri signing guide](https://v2.tauri.app/distribute/sign/windows/).

**UNVERIFIED readiness work:** define stable publisher/product identity, signing provider, SHA-256/RFC3161 timestamp policy, and a secret-free CI signing boundary. Sign the application/engine executables and installers as appropriate, verify signatures with SignTool, and separately verify third-party artifact provenance. Keep an unsigned local spike build clearly identified. No certificate store/private keys were inspected, no certificate was requested, and nothing was signed.

### 8.3 Machine inventory: executed from WSL

**VERIFIED (machine, 2026-10-05):**

| Item | Result / scope of observation |
| --- | --- |
| WSL | Linux `6.18.40.1-microsoft-standard-WSL2`, x86_64, glibc 2.43 |
| Windows | `cmd.exe /c ver`: **10.0.26300.9550**; CIM: **Windows 11 Pro**, 64-bit, build 26300 |
| CPU/RAM | **13th Gen Intel Core i7-13700HX**, 16 cores / 24 logical processors; **34,053,414,912 bytes** reported physical memory (~31.71 GiB) |
| GPU 1 | **Intel UHD Graphics**, driver **32.0.101.7088**, current reported 1920×1080 mode |
| GPU 2 | **NVIDIA GeForce RTX 5060 Laptop GPU**, driver **32.0.16.1714** / NVIDIA-SMI **617.14**, **8151 MiB** GPU memory, WDDM |
| NVIDIA CUDA report | NVIDIA-SMI reports **CUDA UMD Version 13.4**; this is not evidence that a CUDA compiler/toolkit is installed |
| Windows Node/npm | `C:\Program Files\nodejs\node.exe` **v24.18.0**; npm **11.16.0** |
| Windows FFmpeg/ffprobe | **9.0.1-full_build-www.gyan.dev**, built with GCC 16.1.0; GPL/version3/static enabled, many GPU features compiled in |
| WebView2 | `C:\Program Files (x86)\Microsoft\EdgeWebView\Application\154.0.4258.53` exists |
| HEVC Video Extensions | current-user `Microsoft.HEVCVideoExtension` **2.5.33.0**, reported Status **Ok**; actual decoder/license use in WebView2 remains UNVERIFIED |
| Windows Rust | `rustc`/`cargo` not on Windows PATH; default user `.cargo\bin` not found in checked locations |
| MSVC / SDK | `cl`, CMake, Ninja, SignTool not on Windows PATH; default `vswhere.exe`, Visual Studio directories, and Windows Kits 10 bin directory not found |
| Packaging tools | `makensis`, `candle`, `light` not on Windows PATH |
| Misleading `link` | found `C:\Users\<user>\AppData\Local\hermes\git\usr\bin\link.exe`; this is **not evidence of an MSVC linker** |
| WSL tools | native Linux `node`, `rustc`, `cargo`, `ffmpeg`, `ffprobe`, `cargo-xwin` not on PATH; checked conventional alternate Linux binary paths did not reveal them |
| WSL npm | PATH resolves `/mnt/c/Program Files/nodejs/npm`, returns **11.16.0**; it is a Windows installation bridge, not native Linux Node |
| Windows interop | `cmd.exe`, `powershell.exe`, `nvidia-smi.exe` callable; `wmic.exe` not found, so GPU inventory used PowerShell CIM |

**UNVERIFIED completeness:** absence from PATH/default directories is not proof no custom installation exists anywhere. No full-disk search was performed. No working Rust/MSVC Windows build environment was demonstrated. Installed runtime/extension metadata is not a video playback benchmark.

Commands used for inventory (PowerShell executed using `-NoProfile -NonInteractive -EncodedCommand` from Python in WSL; no script file created):

```powershell
# Separate read-only invocations/queries:
cmd.exe /c ver
nvidia-smi.exe
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture
Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,VideoModeDescription
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors
Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory
Get-AppxPackage '*HEVC*' | Select-Object Name,Version,Status
# Get-Command for node/npm/rustc/cargo/ffmpeg/ffprobe/cl/link/cmake/ninja/
# signtool/makensis/candle/light; Test-Path for vswhere/VS/SDK/Rust directories.
```

Windows FFmpeg location observed:

```text
C:\Users\<user>\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.1-full_build\bin\ffmpeg.exe
```

### 8.4 Executed GPU encode/decode smoke tests

**VERIFIED (machine):** `ffmpeg.exe -hide_banner -hwaccels` reports `cuda`, `vaapi`, `dxva2`, `qsv`, `d3d11va`, `opencl`, `vulkan`, `d3d12va`, and `amf`. Several are merely build entries. `-encoders` lists H.264/HEVC NVENC, QSV, AMF, MF, and software x264/x265 variants; that list was not used as a pass result.

All six encode invocations used this exact argument template with the substitutions below, generated lavfi input, and **no input/output media file set**:

```text
ffmpeg.exe -hide_banner -loglevel error -f lavfi -i testsrc2=size=1280x720:rate=30 -frames:v 30 -an -c:v ENCODER -pix_fmt FORMAT [PROFILE_OPTIONS] -f null -
```

| ENCODER | FORMAT | PROFILE_OPTIONS | Exit | Wall time, seconds |
| --- | --- | --- | ---: | ---: |
| h264_nvenc | yuv420p | none | 0 | 3.302 |
| hevc_nvenc | p010le | `-profile:v main10` | 0 | 0.439 |
| h264_qsv | nv12 | none | 0 | 0.629 |
| hevc_qsv | p010le | `-profile:v main10` | 0 | 0.630 |
| h264_amf | nv12 | none | 171 | 0.152 |
| hevc_amf | p010le | `-profile:v main10` | 171 | 0.135 |

Both AMF errors start with **`DLL amfrt64.dll failed to open`** / failed hardware device context. The machine inventory contains no AMD GPU. These are successful/failed encoder executions, **not** measured export-speed claims; the first NVENC run includes a cold-start penalty.

For decode tests, another pair of encodes used the same NVENC settings, replacing the null output with `-f h264 pipe:1` or `-f hevc pipe:1`. WSL Python retained stdout bytes in RAM: **448,592 bytes H.264**, **441,143 bytes HEVC Main10**, both encode exits 0. Those bytes were supplied directly to each Windows decoder's stdin, using:

```text
ffmpeg.exe -hide_banner -loglevel verbose -hwaccel HW -hwaccel_output_format HWFORMAT -f CODEC -i pipe:0 -frames:v 30 -an -progress pipe:1 -f null -
```

The **six actual combinations** were `CODEC=h264/hevc` × `(HW,HWFORMAT)=(d3d11va,d3d11)/(cuda,cuda)/(qsv,qsv)`. Every invocation returned exit **0**, `frame=30`, `progress=end`, and **30 decoded frames / 0 decode errors**. Logs showed the requested hardware output pixel format; QSV explicitly selected Intel UHD adapter `8086:a788` and oneVPL video-memory surfaces. File set: generated in-memory bitstreams only. No test functions or collected unit-test cases were involved.

**UNVERIFIED:** these 720p one-second smoke tests do not prove 1080p/4K/5K, 50/60/120 fps, actual DJI decoding, visual correctness, MP4 muxing, combined filter/encode performance, GPU resource sharing, or WebView2 playback. MF encoders, software fallback, and D3D12VA were listed but not executed. Neither mpv nor GStreamer nor a Tauri window was launched.

## 9. Phase 0 spike: exact acceptance gates

Every criterion below is **UNVERIFIED / proposed**, not a claim of completed work. The spike should be a small separately authorized implementation, not the editor. Capture fixture hashes/ffprobe metadata, dependency lockfiles, native DLL/EXE hashes and build manifests, OS/driver/runtime/adapter versions, exact commands, raw timing logs, and a result for every applicable gate. Use release builds for performance and instrumented/debug builds for ownership/resource correctness.

### 9.1 Fixed workloads and measurement rules

Use real drone fixtures plus synthetic numbered frames, flashes/audio clicks, ramps/charts, and two clips with different imagery. Every fixture must identify codec/profile/level, bit depth/chroma, coded/display size, rotation, PTS/timebase, GOP, and audio. Include MP4 with `moov` at the beginning and end, one MOV variant, B-frames, 29.97/59.94, and a VFR/edit-list fixture. A synthetic low-bitrate stream cannot stand in for a long high-bitrate DJI recording.

| Fixture group | Minimum requested cases |
| --- | --- |
| Compatibility | H.264 8-bit and HEVC Main 8-bit / Main10 10-bit 4:2:0; successful stream interpretation or explicit rejection/proxy recovery |
| Native originals | 3840×2160 at 30, 50, 60 fps; ≥150 Mb/s representative source where available |
| Large originals | representative 5120×2700 and 5312×2988 at available 30/60 fps; no claim that every drone records every listed mode |
| High rate | 1080p120 and 4K100/120 where fixtures exist; test decode and project-time sampling separately from monitor refresh |
| Proxies | 540p, 720p, 1080p at matching source/project PTS, 30 and 60 fps; short-GOP and one all-intra comparison |
| Timeline | 2 active video clips, crossfade, transform, exposure/saturation, 33³ LUT, speed ramp 0.25×→2×, one overlay, and audio |
| Scale/stability | ≥20 GB source file or equivalent genuine long recording; 100-clip project; 30-minute playback/scrub session |

Measure both cold and warm startup/seek separately. For warm p95 values collect **at least 200 operations** after warmup. Playback runs last **10 minutes** per key workload. Report decode completions, deliberately skipped source frames, missed scheduled output frames, and displayed frames independently. A display at 60 Hz does not make native 120 fps source playback a dropped-frame failure when the project policy intentionally samples at 60 fps.

### 9.2 Gates

| ID | What must be proved | Measurable pass criterion / consequence |
| --- | --- | --- |
| G1 | Native Windows build and reproducible inventory | Fresh Windows build runs without WSL or development PATH dependencies; exact lockfiles/artifact hashes captured; Rust/MSVC/SDK setup documented. Tauri 2 version is pinned. |
| G2 | Source decoding and recovery | Every required fixture yields correct dimensions/bit depth/PTS and reference frame identity. Hardware claim requires logged device/pixel format. Unsupported hardware routes enter a working software/proxy path within 5 s without crashing or changing originals. |
| G3 | Actual WebView2 capabilities | In packaged Tauri, record `<video>`, WebCodecs, secure context, MediaCapabilities, WebGPU device/import results per codec config. Repeat on a separate VM/machine with HEVC extension absent; do not uninstall the user's extension. No false “supported” promise survives a decode failure. Browser-only original-HEVC architecture is rejected if any required target lacks a supported recovery path. |
| G4 | Single-stream native playback | On this workstation: 1080p60 proxy and 4K60 HEVC Main10 playback for 10 min, missed scheduled output frames ≤0.5%, no stall >100 ms after warmup, frame scheduling jitter p95 ≤one output-frame interval. For 5K/high-rate, either same target at project rate or deterministic proxy switching within 5 s; report native decode fps separately. |
| G5 | Exact seeking/stepping | 200 randomized seeks per numbered fixture: **100% target-frame identity** under the defined PTS interval policy; warm p95 ≤100 ms on 1080p short-GOP proxy and ≤300 ms on original 4K long-GOP. 100 forward/back steps correct, no accumulated frame offset. Obsolete seek generations never present after a newer seek settles. Record cold seeks separately. |
| G6 | Integrated native monitor | 100 resize/layout operations at each 100/125/150/200% scaling and moves between different-DPI monitors: rectangle error ≤1 physical pixel after settling, geometry update p95 ≤one UI frame, no persistent black/overdraw/bleed. Menus/modals, focus, mouse input, minimize/restore/fullscreen, and suspend/resume behave correctly. If unavailable monitors prevent execution, this gate remains unverified. Failure triggers separate native monitor or browser proxy surface; do not declare seamless embedding solved. |
| G7 | Native frame interop | Trace decode→composite→present. For preferred 4K hardware route: **zero CPU pixel readback on steady-state preview**, ≤1 necessary GPU frame copy before composition, no cross-adapter transfer unless explicitly selected/measured. Retain/release surfaces safely through 10,000 frames/seeks; no resource-use-after-free/debug-layer errors. D3D11→wgpu must pass separately; otherwise keep D3D11 or measured proxy uploads. |
| G8 | Two-stream live timeline | Fixed G9-equivalent effect subset at 1080p60 output, two active proxy decoders and audio: GPU composition p95 ≤8 ms; missed output frames ≤0.5% over 10 min; edit→visible update p95 ≤100 ms for cached/ready inputs. Exactly correct clip IDs/transition endpoints at boundary frames. Original two-stream 4K is a separately reported stretch goal, not silently implied. |
| G9 | Preview/final equivalence | Same original inputs and 1080p output size/time, at least 100 sampled frames covering LUT, color, transform, cut/crossfade boundaries and ramps: exact source-frame/transition identity; pre-encode mean absolute SDR error ≤1/255 per channel and p99 ≤3/255 against canonical render. Two runs on the same backend/config agree within the same tolerance. Color ramps remain monotonic and Main10 input is not prematurely quantized before grading. Proxy quality differences recorded separately. Any unsupported effect uses canonical cached sections or is excluded from MVP. |
| G10 | Retiming and audio | Ramp source PTS agree with analytic/reference integration to ≤0.5 source-frame interval under the stated rounding policy; freeze/constant-speed tests match. Audio click/flash sync stays within ±20 ms over 10 min; timeline seeks recover sync within 200 ms, without persistent crackles. Export audio/video duration mismatch ≤one output-frame interval. Pitch policy explicit. |
| G11 | Bounded memory and demux | ≥20 GB sources never fully materialize in RAM. Active compressed cache ≤128 MiB/clip; decoded cache has a documented frame/byte limit. Total 1080p two-clip preview process-tree private memory ≤1.5 GiB and GPU budget ≤2 GiB on this machine; last 20 minutes of a 30-minute session grow <100 MiB. JS route: demux CPU overhead ≤10% and no main-thread demux long task >50 ms. Higher-resolution DPB budgets reported separately. |
| G12 | SharedBuffer only if selected | Sustained 1080p30 and 4K30 for 10 min: transfer+browser upload p95 ≤8 ms, missed output frames ≤0.5%, no ring overwrite/torn frames, queue ≤3, restart/navigation cleanup demonstrated. Failure removes raw-browser transport from architecture; it does not block native presentation. |
| G13 | Export/device validation | Actual encode+MP4 mux+ffprobe+decode at selected shipping dimensions/profile for NVENC and QSV here; AMD on a real AMD host, and CPU fallback with the audited shipping build. Correct bit depth/PTS/frame count, no zero-packet “success”; timeout/failure marks only that route unavailable. The chosen baseline export remains functional without a supported GPU. |
| G14 | Packaging and recoverability | NSIS install/run/uninstall on clean Windows 11 x64 with no Rust/Node/FFmpeg PATH and an offline test route; packaged DLL/sidecar resolution works. WebView2 missing/too-old handled by documented bootstrap or clear actionable failure. Kill engine/renderer once: UI remains responsive, no source modification, and reload/restart or fallback within 5 s. Proxy/export cancellation stops work ≤2 s and discards only owned partial outputs. MSI build demonstrated on Windows if MSI remains a promised target. |
| G15 | Redistribution/signing readiness | Artifact-by-artifact license/build/source record; no shipping artifact marked nonfree; GPL choices explicit rather than mistaken for LGPL. Bundle paths/hashes fixed; signing command accepts an external secret/provider and verifies output on Windows. If no certificate exists, signing execution is explicitly unverified and is a release gate, while unsigned Phase 0 operation can pass. |

### 9.3 Minimal spike sequence and stopping rules

**UNVERIFIED proposed sequence:**

1. Establish Windows-native build/tool inventory (G1), then packaged WebView2 capability matrix (G3). This is a diagnostic comparison, not the final engine selection.
2. Prove one native FFmpeg frame and a numbered-frame seek; then continuous D3D11 preview with a fixed monitor rectangle (G2/G4/G5/G7).
3. Prove Tauri/native composition under resize/DPI/overlapping UI before adding effects (G6). Use the dedicated native window fallback immediately if the integrated route fails.
4. Add exactly the stated two-clip/effect/ramp/audio subset and compare an offscreen final render (G8/G9/G10/G11). A single clip playing smoothly is insufficient to adopt the engine.
5. If custom native work fails a hard gate, test GStreamer/GES against the **same** workloads. Do not accept a sink demo as proof of the timeline graph. If both are too expensive, choose the libmpv/canonical-cached-section MVP and record its interactive limitations.
6. Prove shipping-build GPU/software export, clean installation, and license/signing readiness (G13–G15). Run SharedBuffer G12 only if raw browser delivery is still a real contender.

**UNVERIFIED adoption rule:** native FFmpeg/compositor requires G1/G2/G4–G11/G13/G14, plus a documented G3 result and G15 release plan. A failed optional wgpu or SharedBuffer route is acceptable if an explicit alternative passes. Browser proxy architecture must actually pass G3/G5/G8–G11/G13/G14 and preserve original-based final render. Cached libmpv fallback must pass exact seeking, source/proxy mapping, canonical render/cached playback equivalence, audio, memory, and packaging; it must explicitly state that complex parameter changes incur rendering latency and cannot claim the full G8 live-effects result.

**Remaining UNVERIFIED decisions:** current-machine WebView2 decode/WebGPU behavior; 4K/5K/high-rate playback; native HWND/transparency/DPI integration; GPU interop and color precision; audio/timeline scheduling; exact preview/export parity; Windows Rust/native library builds; AMD hardware validation; final distributable artifacts and signing. The machine probes establish a useful dual-GPU test host with working small NVENC/QSV/D3D11VA/CUDA routes, not an already validated editor architecture.
