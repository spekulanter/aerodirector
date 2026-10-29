# UNVALIDATED EXPERIMENTAL HARNESS - DO NOT RUN

# Native UI Timeline Persistence Proof

This script proves that the AeroDirector app correctly persists clips across save/close/reopen cycles.

## What it proves

1. **Clip insertion**: A clip can be inserted onto the timeline via Source Monitor (I/O/E keys)
2. **Save persistence**: The clip is saved to project.json with correct clip_id, media_id, in/out points
3. **Close/reopen persistence**: After closing and reopening the project, the clip persists with identical properties
4. **Export**: The project can be exported to a video file with correct frames/duration

## How it works

The script drives the actual user UI end to end:

1. **New project**: Creates a new project via UIA button click
2. **Import media**: Imports synthetic media via native file dialog
3. **Select media**: Clicks media item in Media Bin (CDP DOM dispatch)
4. **Append clip**: Presses E key in Source Monitor (CDP keydown dispatch) to append clip to timeline
5. **Save As**: Saves project via native file dialog
6. **Close app**: Closes project via UIA button click
7. **Reopen app**: Reopens saved project via native file dialog
8. **Verify persistence**: Checks that clip_id, media_id, and clip properties are preserved
9. **Export**: Exports project to video file and verifies frames/duration via ffprobe

## Key assertions

- After E key press: exactly 1 clip on timeline with clip_id `clp_0000000000000001`
- After Save As: project.json contains exactly 1 clip with matching clip_id
- After Close/Reopen: timeline still has 1 clip with identical clip_id and media_id
- After Export: export file exists with frames > 0, width=1920, height=1080

## Usage

```powershell
powershell.exe -File scripts/native-ui-timeline-persistence.ps1 -ExePath <path-to-aerodirector.exe> -CdpPort 9359
```

### Parameters

- `-ExePath`: Path to prebuilt aerodirector.exe (optional, skips build phase)
- `-CdpPort`: WebView2 CDP port (default: 9359, must be free)
- `-RunRoot`: Evidence root directory (optional, auto-generated if not set)
- `-CleanRunDir`: Delete synthetic media/project/exports after run (logs kept)
- `-TargetDir`: Cargo target dir override (default: `<repo>\target-windows`)
- `-RunBase`: Parent for per-run directory (default: `C:\dev\aerodirector-reviews\native-ui-timeline-persistence`)

## Output

The script produces:

- `run.log`: Full run log with PASS/FAIL assertions
- `run-summary.json`: Structured summary with clip persistence and export metrics
- `app-liveness.log`: Timestamped app liveness records
- `app-stdout.log` / `app-stderr.log`: Captured app output streams
- `export-probe.json`: ffprobe output for exported video

## Exit codes

- `0`: All assertions passed
- `>0`: Number of failed assertions

## Limitations

- Requires Windows 11 x64 with PowerShell 5.1
- Requires ffmpeg and ffprobe on PATH
- Requires WebView2 runtime
- CDP port must be free and unique per worker
- Synthetic media generation requires ffmpeg lavfi support

## Differences from native-ui-smoke.ps1

This script is a focused proof of timeline persistence, not a full smoke test:

- **Simpler**: Only 9 stages vs. the full smoke test's comprehensive flow
- **Focused**: Proves clip persistence across save/close/reopen, not all UI features
- **Export verification**: Verifies export file exists with frames/duration, not just modal completion
- **No real mode**: Always uses synthetic media, no owner source footage support
- **No consented overwrite**: No overwrite confirmation testing

## Run stages

1. `new-project`: Create new project, verify rev 0
2. `import-media`: Import synthetic media, verify in media bin
3. `select-media`: Click media item, verify Source Monitor shows frame 0/29
4. `append-clip`: Press E key, verify 1 clip on timeline with correct clip_id
5. `save-as`: Save project, verify project.json has 1 clip with matching clip_id
6. `close-app`: Close project, verify "No project open" status
7. `reopen-app`: Reopen saved project, verify "saved" status
8. `verify-clip-persistence`: Verify clip_id, media_id, and clip properties preserved
9. `export`: Export to video, verify file exists with frames > 0, 1920x1080
