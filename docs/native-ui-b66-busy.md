# Native proof harness for PR #66 (shared `busy` flag lifetime)

Rows **R-B66-1 / R-B66-2 / R-B66-3** of
`/mnt/c/dev/aerodirector-reviews/project-operation-busy/native-acceptance-plan.md`.

Two artifacts, deliberately split so that the thing that drives Windows cannot also
decide whether it succeeded:

| file | role |
| --- | --- |
| `scripts/native-ui-b66-busy.ps1` | drives the real app and **records** `events.jsonl`. Never decides a row. |
| `scripts/b66/verdict.mjs` | offline parser: turns `events.jsonl` into row verdicts. Fails closed. |
| `scripts/b66/parse-run.mjs` | offline CLI driver. Exit code **is** the verdict: `0` PASS, `1` FAIL, `2` UNPROVEN, `3` BLOCK, `4` usage. |
| `scripts/b66/sample-run.mjs` | the canonical sample run; doubles as the executable definition of the event schema. |

`scripts/native-ui-smoke.ps1` and `docs/native-ui-smoke.md` are **frozen accepted
evidence** and are not touched. The plumbing this harness needs is copied
self-contained rather than dot-sourced, because dot-sourcing the smoke harness
would execute its whole scenario.

Nothing here has been run against the app. There is no GUI, native, cargo, pnpm or
build evidence in this change; see *Limitations*.

## What is measured

`busy` is a single shared flag. Before PR #66, `run()` raised and cleared one
boolean per call, so a second command that finished first cleared it for both. A
job-triggered `refresh()` (dispatched by `jobStore.tsx` with no `busy` gate of its
own) could do that while an **Open** was still awaiting its native dialog, which
re-enabled Save / Save As / Close - the commands that carry no revision token and
act on whichever project the host holds. PR #66 counts in-flight scopes instead, so
only the last one leaving clears the flag.

The window is created by clicking TopBar **Open** while a One Tap generation runs.
That is reachable because Open is gated on `busy` only, and a generation does **not**
go through `run()`, so `busy` is false while the job is in flight.

The overlap itself is invisible, so it is proven by a structural oracle: the
automatic **One Tap to Studio** navigation can only happen if `refresh()` resolved,
and `refresh()` completing while the dialog is still up means its scope entered and
left *inside* the Open scope (counter 1 -> 2 -> 1). That observation is called
**P0'**.

| row | claim | needs P0'? |
| --- | --- | --- |
| R-B66-1 | an overlapping refresh does not re-enable the tokenless commands | yes |
| R-B66-2 | edits stay refused through the overlap, proven by effect | yes |
| R-B66-3 | the counter returns to 0, nothing is wedged, the project is intact | no |

If P0' does not hold - the jump is only seen after the dialog closes - R-B66-1/2 are
reported **UNPROVEN (native event delivery queues behind the modal dialog)** with the
timestamps as evidence. That is a legitimate finding about an external dependency
(WebView2 / `@tauri-apps/plugin-dialog`), not a harness failure, and it must never be
recorded as PASS.

## Fixture (operator prep, before any lease)

The app cannot open a project from argv or an environment variable, and the sequence
rate **cannot be changed after creation** (there is no rate-mutation command
anywhere), so the fixture is a hand-written disposable `project.json`. Recommended
triple, chosen because `lattice = step = 1` makes the outcome independent of which
candidate window wins the score sort:

- clip `b-grid-48-1001f.mp4` (48/1, 1001 frames) from the synthetic pool
- `core.frame_rate` = `"48/1"` (not 29.97)
- Style `Highlight`, target **3 s via the Custom radio** - there is no 3 s preset;
  the presets are 30/60/90

Expected plan: exactly **1 clip**, 144 source frames = 144 sequence frames, no
shortfall. A 48/1 clip in a `30000/1001` project gives `lattice = 1001` source
frames, every candidate is 144, so `144/1001 = 0` and the job fails
`one_tap_no_candidates`.

`%LOCALAPPDATA%\studio.aerodirector.desktop\jobs\b66\` must contain
`proxies\b-grid-48-1001f.mp4` and `analysis\b-grid-48-1001f.json`. One Tap skips any
media whose proxy is not a real file **inside** the app job cache, and skips the
analysis report only if it sits at `<proxy>/../../analysis/<stem>.json`. Create plain
directories - a junction or symlink is resolved by `canonicalize` and can break the
`starts_with` check. The project document itself:

```json
{"format_version":2,
 "core":{"id":"prj_0000000000000001","frame_rate":"48/1","tracks":[
   {"id":"trk_0000000000000001","name":"V1","kind":"video","magnetic":true, "clips":{}},
   {"id":"trk_0000000000000002","name":"V2","kind":"video","magnetic":false,"clips":{}},
   {"id":"trk_0000000000000003","name":"T1","kind":"title","magnetic":false,"clips":{}},
   {"id":"trk_0000000000000004","name":"A1","kind":"audio","magnetic":false,"clips":{}},
   {"id":"trk_0000000000000005","name":"A2","kind":"audio","magnetic":false,"clips":{}},
   {"id":"trk_0000000000000006","name":"A3","kind":"audio","magnetic":false,"clips":{}}]},
 "media":[{"id":"med_0000000000000001",
   "original_path":"<pool>\\b-grid-48-1001f.mp4",
   "proxy_path":"%LOCALAPPDATA%\\studio.aerodirector.desktop\\jobs\\b66\\proxies\\b-grid-48-1001f.mp4",
   "frame_rate":{"num":48,"den":1},"time_base":{"num":1,"den":12288},"frame_count":1001,
   "duration":{"ticks":"256256","time_base":{"num":1,"den":12288}},
   "resolution":{"width":1920,"height":1080},
   "has_audio":false,"dji_summary":null,"srt_path":null}],
 "ui":null,"resolution":{"width":1920,"height":1080}}
```

`proxy_path` must be the expanded absolute path. `ticks = 1001 * (12288/48) = 256256`.
Every struct is `deny_unknown_fields` and every `media` key is required. Jobs are
never persisted, so a hand-written project has zero job records and Generate is not
blocked by `anyJobActive`.

## Running

```
powershell -File scripts\native-ui-b66-busy.ps1 `
  -ExePath <prebuilt>\aerodirector.exe -FixtureProject <run>\b66-fixture.json `
  -RunBase C:\dev\aerodirector-reviews\b-busy-native-proof `
  -CdpPort <unique> -ExpectHead <40-hex head of the arm under test> -Arm head
```

A prebuilt `-ExePath` is **required**; the harness never builds. `-CdpPort` must be
unique to this worker: cleanup stops only processes whose command line carries
`remote-debugging-port=<this port>` followed by a non-digit, so it can never claim
another run's webview, and it reports how many unrelated processes it left alone.

Then, offline:

```
node scripts/b66/parse-run.mjs --events <run>\events.jsonl `
  --script scripts/native-ui-b66-busy.ps1 --arm head `
  --base f9599f189435bb74d08877938a62a81edecca8cb --head <40-hex> `
  --port <unique> --evidence-root C:/dev/aerodirector-reviews/b-busy-native-proof `
  --out <run>\verdict.json
```

Expectations come from the **caller**, never from the run, and the script digest is
recomputed from the file on disk, so a log cannot vouch for itself.

## Why one arm is not enough

R-B66-1 measured only at head shows "the buttons are disabled while a dialog is
open", which is also true at base for the first moments. The claim is specifically
*still disabled **after** an overlapping refresh settled*. So the same script must
also run with `-Arm base -ExpectHead f9599f1...` in a separate read-only worktree,
where Save / Save As / Close are expected to lose `disabled` between
`t_refresh_done` and `t_busy_clear`. Pass `--differential-file <other arm's
verdict.json>`; without it the parser keeps the lone-arm caveat on the record. The
host is byte-identical across the two arms, so any difference is attributable to
`store.tsx` / `operationGate.ts` alone.

## How a false PASS is prevented

- A missing field, an absent control, a `disabled` value that is not literally
  `true`/`false`, a truncated log line, or a log with no events downgrades a row;
  nothing upgrades one.
- Pins: full 40-hex head and base, full 64-hex script digest recomputed from disk,
  `dirty == 0`, `exe_kind == "supplied"`, and the arm must match what was claimed.
- Ownership: the recorded CDP port and run root must be this run's, cleanup must
  have killed nothing outside the port marker, and cleanup must have been recorded.
- Deadlines: every bounded phase must report itself; a phase that never reported is
  treated as blown, and the whole run must fit the practical deadline.
- Scenario integrity: the measured dialog must have been **cancelled**. Completing
  it runs `project_open`, which calls `jobs.cancel_all()`, so no row can be claimed.
  The fixture load also completes a dialog, which is why dialogs and actions carry a
  `phase` and the setup phase is excluded rather than inferred.
- No control may be activated twice: a retry after a click that may already have
  landed cannot be attributed, so it blocks.
- Non-terminating PowerShell errors are counted and shipped; a run with any is
  blocked, because a green assertion count can hide them.

## Limitations

- **Not executed.** No app, GUI, native window, CDP, UIA, cargo or pnpm run happened
  for this change. `live_gui_verified` for PR #66 remains false.
- **P0' is undecidable from source.** Whether WebView2/Tauri delivers `job://done`
  while a modal `#32770` owns the window is a property of external dependencies.
- **`app_cache_dir()` on Windows** is corroborated only by an archived Phase-0 spike,
  not by current code. Verify the directory empirically before spending a lease.
- **A Preview render contends for the same mutex.** On Studio mount, PreviewPane
  auto-submits `renderPreview` with no user action. It is not wrapped in `run()`, so
  it does not raise `busy`, does not autosave and does not change the revision - the
  expectations above survive - but `start_render` briefly holds the project mutex
  inside the measurement window. If P0' fails, this is an alternative cause to
  modal queuing, and the run log cannot fully distinguish the two.
- **`s` (split) is structurally dead with this fixture.** One 144-frame clip at 48/1
  makes the manual grid equal the whole clip, so the playhead only rests at 0 or
  `clipEnd` and `s` always refuses. `,` at playhead 0 clamps to 0 and is a no-op.
  **`.` is the only key with an observable effect** - it moves the playhead to
  `clipEnd`, which renders `.TimelinePlayhead` with an inline `left`. R-B66-2's
  clip-count half is therefore weak by construction; its playhead half is the real
  differential. A live `s` probe would need mixed clip lengths (e.g. a 7 s target
  with both grid clips), which deviates from the accepted 3 s scenario.
- **`project_writes` is a sampling measure** - distinct fixture hashes observed minus
  the initial one - not a kernel write count.
- **Harness size.** 603 lines against the 400-line target; see the delivery report.

## Offline gates

`/mnt/c/dev/aerodirector-reviews/b-busy-native-proof/run-gates.sh` - no app, no GUI,
no build, no lease, no network. It runs the two `node --test` suites, the accepted
argument-mode `+` scanner (plus a deliberately buggy fixture proving that scanner is
not vacuous), an ASCII-only check (plus its own negative control), a number-led `+`
check, a real PowerShell AST parse, an `Add-Type` C# compile in a throwaway process,
the line budget, and a scope check that no product source was touched.
