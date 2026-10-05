# AeroDirector verification plan

Required checks come from [C23](proposal/CLAUDE_RESPONSE.md#c23--major--independent-oracles-exercised-failure-paths--accept), [C01/C13/C17/C18](proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item) and the [merged spikes](ROADMAP.md). This repository currently contains planning; suite names below specify future coverage, not completed tests.

## Layers

| Layer | Required coverage |
|---|---|
| Unit | Command compilation/validation/inverses; schema migration goldens; time API and source containment; DJI parsers; node math; cache-key/preset/argv builders. |
| Property | Every whitelisted rate's frame/sample round trips; rational timebases 1/90000, 1/1000, 1/10^6, 1/10^9, 1001/60000, ±1 tick boundaries, last frame, VFR, edit-list/negative PTS; 240→25/29.97 conform. Edit→undo identity, redo/new-edit behavior; accept→undo snapshot hashes, receipt idempotency, arbitrary parser input. Rebase footprint completeness ≥10^5 cases only gates the stretch implementation. |
| Integration | Actor SQLite commits/receipt/outbox, lock/second instance, disk-full, cache generation/eviction leases/relink hash collision, capability real encodes, worker crashes/cancel/shared memory, source handles, path races, cross-grant/project authorization. |
| UI | Real Tauri app: track operations/review/diff/A-B, stale Regenerate/Review only, viewport/focus/DPI/zoom/modal handshake, keyboard transport, device loss/hot-unplug, patch-loss resync. DOM-only tests cannot certify HWND behavior. |
| End-to-end | Clean NSIS install/upgrade/uninstall; import→trim/split/music/color→proxy/preview→original export→reopen. Both CLIs × Windows/WSL pair/bind/read/draft/submit/human accept/undo. GPU-less software baseline; Intel-only and AMD claims on that hardware. |

Select suites explicitly and fail if an intended suite collects **zero cases**. Record collected cases separately from test functions; no silent filter/skip success. Required hardware/corpus absence is **unverified**, never passed. Lock tolerances/workloads before measurement; failed gates close only with an implemented passing substitute or owner-approved scope change.

## Synthetic lavfi fixtures and private corpus

Use lavfi generators for numbered/barcode/color frames, distinct clip IDs, sky/foliage/motion/range ramps, alpha/crossfade patches and synchronized flashes/audio clicks. Include rational 29.97/59.94, long GOP/B frames, VFR, odd timescales, negative PTS, MP4 edit lists/moov placement, 4:2:2, rotation/SAR, AAC priming, and 44.1/48/96 kHz mono/stereo/5.1. Expected source frame IDs and click times come from fixture manifests/independent generators, not the renderer under test.

Check in ≤4 MB total tiny bitstreams covering H.264, HEVC Main10, VFR/edit list, 4:2:2 and AAC priming with provenance, encoder/version/parameters and SHA-256. Main10 may be encoded once with dev NVENC/QSV or a dev-only tool; shipping LGPL cannot be assumed to reproduce it. Larger media is generated/downloaded privately and hash-pinned. Fuzz each SRT family for ten minutes in SP-08 and parser/command schemas in scheduled fuzz smoke.

Owner Q3 names must-support DJI models and supplies a **private** corpus; do not upload it or GPS/serials to CI/artifacts/providers. Track codec/profile/depth/chroma, resolution/fps/timebase, model/color metadata/LRF equivalence and SRT/djmd telemetry in a sanitized manifest. V1 import acceptance uses ≥50 clips/≥100 GB; synthetic clips cannot certify real sustained high-bitrate DJI decoding. Missing must-support samples block SP-08/V1 claims. See [DJI research](research/dji-skycut-nle.md).

## Independent render/audio oracles

Use exact rational source-selection oracles and CPU f64 color/LUT references independent of GPU code. Cover every C-1…C-7 domain edge, tetrahedral LUT, legal/full/super-white/HLG/alpha ramps and real model LUTs. G9 compares preview vs export on originals at equal size ≥100 frames: exact source/transition identity, pre-encode mean ≤1/255 and p99 ≤3/255. Compare separately against independent correctness oracles; keep lossy decoded output tests separate. Same-backend reruns meet parity; Main10 cannot quantize before grading.

SP-06 externally measures flash/click A/V via camera/mic or loopback + desktop duplication QPC, ±20 ms over ten minutes, Bluetooth ±40 ms. Test sample counts from absolute endpoints, seek/preroll vs continuous, repeat bit-identical pre-encode samples, AAC click ±1 sample before resample, limiter/loudness, non-blocking callback, no steady underruns, no-device playback and ≤500 ms hot-unplug gap. Internal timestamps alone cannot certify speaker/display latency.

## Failure and security experiments

SP-09 injects 1000 kills at commit/publish/outbox boundaries, commit-before-reply disconnect/restart, VM power cut under FULL, disk-full and simultaneous writers. Require no lost acknowledged edit/job, no duplicate effect, correct outbox reconciliation and reopen snapshot hash. Interleaved exposure, ripple/earlier insert, split/dependent transition must either reject stale strict acceptance or produce validated rebase exclusions; no silent overwrite.

SP-10 uses another user, unpaired same-user client, forged actor, two grants/projects, revoked/expired grants, cancelled tasks, focus switching and pipe squatting. Exercise all resource reads/egress gates, source hardlink/junction swap/ADS/device/8.3/Unicode aliases, source in project/cache, same-name exports, worker source write, finalization kill and forbidden manifest input. Require zero unauthorized operations/source byte or metadata changes/unowned modifications. Seed secrets/paths/GPS into nested errors/logs/diagnostics. Low-IL GPU and WSL logon SID need measured evidence.

## Real MCP clients and CI

SP-11 uses **packaged** shim with Claude Code and Codex in native Windows and WSL, testing MCP 2025-11-25 and 2026-07-28. Exercise offline static catalog, `APP_NOT_RUNNING`, version mismatch, clean stdout, image support/degraded fallback, ≤45 s `job_wait`, request receipts, reconnect ownership/budgets and protocol framing. Batch-only vs batch+sugar: ten scripted tasks per combination; record success/calls/latency, adopt sugar only at ≥10 percentage-point success gain. Provider login status is not proof of inference or MCP use. No Mode B test unless later policy conditions authorize its annex.

Windows CI is authoritative: MSVC release/debug-layer builds, pure/core and software integrations, license/ABI audit, NSIS packaging and clean Win11 VM. WSL/Linux lanes test only `aero-core`/`aero-dji` and fuzz smoke, with separate build outputs. A trusted owner-triggered self-hosted GPU runner measures preview/export/audio gates; never execute fork PR code there and keep provider credentials off it. Version/hash/hardware identity is captured per run, ≥200 warm operations for percentiles, ten-minute sustained runs and thirty-minute churn. Publish uncovered matrix cells as unverified. Signing is a release gate; unsigned spike installs are permitted.
