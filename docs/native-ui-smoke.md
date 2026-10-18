# Native Windows UI acceptance harness

`scripts/native-ui-smoke.ps1` drives the real Tauri shell on Windows 11 the way a user does. It
never calls backend commands directly and never takes screenshots.

- **Buttons and native dialogs:** UI Automation (UIA), scoped to the WebView2 document so title-bar
  buttons are never pressed.
- **Observation and DOM events:** the WebView2 CDP endpoint (runtime-only debug port) reads the DOM
  and dispatches the real keyboard events the app listens for (Source Monitor append).
- **Windows PowerShell 5.1:** no new dependencies; the file stays pure ASCII.

## Running

```powershell
# Synthetic lavfi media (default); builds the UI and the app first.
powershell -File scripts\native-ui-smoke.ps1 -CdpPort 9359 -TargetDir C:\dev\<worktree>\target-windows `
  -RunBase C:\dev\aerodirector-reviews\<task>\runs

# Prebuilt exe + real read-only footage (names never logged; shown as source-1, source-2, ...).
powershell -File scripts\native-ui-smoke.ps1 -ExePath <aerodirector.exe> `
  -SourcePath <clip1.mp4>,<clip2.mp4> -MinTimelineSeconds 45 -MaxTimelineSeconds 120 `
  -CdpPort 9359 -RunBase C:\dev\aerodirector-reviews\<task>\runs
```

Output goes to a unique `run-<stamp>-<pid>` directory under `-RunBase`, with `run.log`,
`run-summary.json`, `app-stdout.log`, `app-stderr.log` and `app-liveness.log`. Pass a port and a
`-RunBase` no other worker uses: the harness only stops processes carrying its own `-CdpPort`
(matched with a digit boundary, so port 935 can never claim 9359's webview), and runs never land in
another task's evidence tree. `-CdpPort` defaults to `9359`; still pass it explicitly.

## Application liveness

A dead application and a missing button look identical through UIA and CDP: both stop answering. So
the run keeps its own `PROCESS_QUERY_LIMITED_INFORMATION` handle on the application (PowerShell 5.1
cannot read `ExitCode` from a `Start-Process -PassThru` object once it is gone), captures the
application's stdout and stderr into the run directory, and writes a dated line to
`app-liveness.log` at every stage boundary, every export poll and every second of every external
probe. Any DOM or UIA failure then names the application's exit status and the last moment it was
certainly alive, instead of reporting "cannot close export modal".

## Flow

New project, Save As, close, Import, import (native Open dialog), media bin and thumbnails,
Source Monitor appends to a timeline, structural edit (split a clip at the playhead, trim an
edge, delete a clip, undo the delete), Save, Close, reopen (native Open), continue editing,
preview, export 4K30, refusal without overwrite consent, consented overwrite, 1080p, Save,
Close, final reopen.

## Assertions that matter

- Studio is detected by `.Studio-main` plus `.Timeline`, not by a heading.
- File dialogs are driven by control id, never by caption, so they work in any locale: filename
  field is the `Edit` with id `1001` (Save) or `1148` (Open); OK/Cancel are ids `1`/`2`; the OS
  overwrite prompt is `CommandButton_6`. All window messages use bounded timeouts.
- UI frame count and rate for each source equal an independent read-only `ffprobe` of the source.
- Timeline length equals the source durations re-expressed at the sequence rate (within one frame
  per clip).
- The **initial `4K30` export and the `1080p` export** each get a full `-count_frames` decode, and
  their resolution, rate and counted frame total equal the timeline length. The consented-overwrite
  round is **not** frame-counted: a second 4K decode would cost minutes for no new information, so
  it is verified by resolution plus rate only. Its record carries `frames: null` with
  `count_frames: false`, which means "not measured": an absent `nb_read_frames` is never reported
  as a frame count of 0, and a full-count probe that loses its value fails the run instead.
- A modal is proven closed (`!document.querySelector('.Modal')`) before the next step starts. The
  heavy `-count_frames` decode of an export runs **after** its modal is closed, never while the
  application is still showing it, so verification cannot mask an application that left.
- Refusal is proven twice: the export reaches `output_exists` *and* the existing destination keeps
  the same size and write time, so a refusal cannot be a silent truncate. The consented overwrite
  is proven by the destination write time advancing plus a container-metadata re-probe of the
  replacement file (dimensions and rate, no decode).
- The export preset list is read from the live modal, so a missing 60p preset is a recorded skip
  rather than an untested claim.
- Real sources are compared by length and mtime before and after the run (never logged).
- Structural edits change clip count and timeline length in the expected direction: split
  increases clip count, trim decreases timeline length, delete decreases clip count, undo
  restores clip count. After save-close-reopen the edited timeline length is unchanged, and
  the final export frame count equals the edited timeline length.

## Not covered

Owner 60p footage is not covered unless supplied through `-SourcePath`; the run records which
presets the UI actually offers. This is the A0 surface only: One Tap, clip protection, pins,
authoritative rate on reopen and tail regeneration are B features and are not asserted here.

## Supplemental Synthetic 60fps Pipeline Test

**STRICTLY SUPPLEMENTAL — does NOT satisfy A0 exit criterion 7.**

A0 criterion 7 requires importing "at least one 2.7K60 clip and one 1080p60 clip" of **real
owner-provided DJI footage**. The `-Synthetic60fps` flag generates synthetic 1080p60 (60000/1001)
lavfi test sources instead, which exercise the pipeline but cannot prove correct handling of
real drone footage characteristics (codec, GOP structure, metadata, color space).

### What it proves

- The app correctly detects a 60fps source rate from media bin metadata
- Timeline frame mapping computes correctly at 60fps sequence rate
- If the export UI offers a 60p preset, the full 60p export flow completes with correct
  resolution (1920×1080), frame rate (60000/1001), and frame count matching the timeline
- If no 60p preset exists, the skip is recorded truthfully (not as a pass)

### What it does NOT prove

- Correct handling of real 2.7K60 or 1080p60 DJI footage (criterion 7)
- Real-time playback performance at 60fps
- Proxy generation or decode behavior for 60fps sources
- Hardware-accelerated export at 60fps

### Usage

```powershell
# Synthetic 60fps pipeline test (opt-in; default mode unchanged)
powershell -File scripts\native-ui-smoke.ps1 -Synthetic60fps -CdpPort 9359 `
  -TargetDir C:\dev\<worktree>\target-windows `
  -RunBase C:\dev\aerodirector-reviews\<task>\runs
```

The flag is ignored when `-SourcePath` is set (real footage mode). Default synthetic mode
(30000/1001) is completely unchanged when the flag is absent.
