# B native GUI acceptance: tail regeneration (groups 6-10)

`scripts/native-ui-b-regeneration.ps1` drives the real Tauri AeroDirector shell on Windows 11 the way
a user does, for the tail-regeneration half of B acceptance: the protected and pinned prefix, the
batch-limit and shortage outcomes, cancellation, the applied-but-unsaved state and undo/redo. It never
calls a backend command, never mutates project state except through clicks and keystrokes, and never
takes a screenshot.

- **Buttons and native dialogs:** UI Automation, scoped to the WebView2 document so title-bar buttons
  are never pressed. The native Open/Save dialogs are driven by control id, not caption, so they work
  in any locale.
- **Observation and DOM events:** the WebView2 CDP endpoint (runtime-only debug port) reads the live
  DOM and dispatches real events into the real React handlers.
- **Windows PowerShell 5.1:** no new dependencies; the file stays pure ASCII.
- **Groups 1-5** (One Tap to editable timeline, submit gates, protect toggle and lock, whole-clip pin,
  authoritative frame grid after reopen) belong to `scripts/native-ui-b-acceptance.ps1` in its own PR.
  Full B acceptance needs both scripts *and* the gaps below closed. **No group in either script has
  executed proof yet: this harness has never been run against the application.**

## Running

```powershell
# Builds this worktree's UI and app, then runs. The rate defaults to the one the sources share.
powershell -File scripts\native-ui-b-regeneration.ps1 -SourcePath <clip1.mp4>,<clip2.mp4>,<clip3.mp4> `
  -CdpPort 9361 -TargetDir C:\dev\<worktree>\target-windows `
  -RunBase C:\dev\aerodirector-reviews\b-gui-regeneration\runs

# Prebuilt exe, explicit rate, and the app-free harness self test instead of a GUI run.
powershell -File scripts\native-ui-b-regeneration.ps1 -SelfCheck `
  -RunBase C:\dev\aerodirector-reviews\b-gui-regeneration\selfcheck
```

At least two `-SourcePath` files are required, and each cancellation attempt consumes one more (see
group 8). Output goes to a unique `run-<stamp>-<pid>` directory with `run.log`, `run-summary.json`,
`app-stdout.log`, `app-stderr.log` and `app-liveness.log`. Pass a `-CdpPort` and a `-RunBase` no other
worker uses: the run stops only processes carrying its own port (matched with a digit boundary), and
the accepted A0 harness keeps its own defaults. The application liveness plumbing is copied from that
reviewed A0 harness on purpose: a dead application and a missing button look identical through UIA and
CDP, so every failure has to name the exit status and the last moment the app was certainly alive.
Shared plumbing was not extracted into a library, because the A0 files are frozen review evidence.

## Proof contract

Assertions are effect based. A row is proven by reading the scoped post-state (the result block, the
clip list fingerprint, the pin list, the status line, the revision delta, the project file hash and
write time), never by scanning `document.body.innerText` for a message: `.visually-hidden` is
clip-based, so every explainer is permanently present in `innerText` and a text scan proves nothing
about what a user can see. Disabled controls are read from the control's own `disabled` state.

`run-summary.json` carries a ledger of the required rows, each one of `PASS`, `FAIL`, `BLOCK`, `SKIP`
or `NOT_RUN`, plus `acceptance_complete`. Every required row starts as `NOT_RUN`, so a run that died
early can never read as a pass for a row it did not execute. `acceptance_complete` is true only when
the application actually ran and every required row passed; with the permanent gaps listed below it is
never true. Exit code `0` means complete, `1` a failure or an error, `3` an incomplete run.

## Rate prerequisite (this decides whether any row can run)

The planner lattice needs the project sequence rate to equal the footage rate. Both come from source:
the analyzer only proposes exact 3, 5 and 8 second windows (`crates/aero-analysis/src/lib.rs:436-451`)
and the planner requires each window to be at least one lattice step (`crates/aero-planner/src/lib.rs:373-378`),
with `M = b/gcd(a,b)` source frames per step for `a = src_den*seq_num`, `b = src_num*seq_den`. A
drop-frame source in an integer-rate project makes `M` far larger than 8 seconds of source: 29.97
footage in a 48/1 project needs 625 source frames (20.85 s), so **every candidate dies** and One Tap
returns `one_tap_no_candidates`, a regeneration returns `regen_no_candidates`. That is a fixture error
and is never logged as a product result.

So the harness probes every source read-only with `ffprobe` (`r_frame_rate` only, nothing written to
the logs) and creates the project at the rate they agree on. An explicit `-SequenceRate` that
disagrees with the footage is reported before launch. After the import the gate is checked a second
time against what the product itself displays per media (`Media-Bin-Meta` shape: `N frames · num/den
fps`); on any mismatch group `fixture-rate-prerequisite` is BLOCKed and every remaining row is marked
BLOCK rather than clicked through. If no source sits at a rate the modal offers, the matched-rate
fixture does not exist and the rows stay blocked.

## Flow and rows

Fixture: New Project at the matched rate, Save As into the run root, Save, Close, reopen through the
native Open dialog from the Import screen (which owns no project, so a user reopens first and each
import then autosaves into this run's disposable `project.json`), import two sources one at a time
through the native Choose Files dialog, leave the screen with `Done`, then the initial One Tap plan
(Highlight at 30 s).

### Navigation reality, which decides the shape of every row

An applied generation auto-navigates to Studio, and Studio **while a project is open** offers no route
back: `Studio.tsx` renders its Home button only in the `state === null` branch, and the TopBar has no
Home or One Tap control. So the only legitimate way to reach a second generation is the real cycle
`Close` (TopBar) → the no-project Studio state → `Home` → `Open` and pick this run's `project.json` →
`One Tap`, and a fresh import needs the same trip because `Home` is the only way onto the Import
screen. Every generation row therefore runs `Stage-Generation`: it reads the timeline on Studio first
(the One Tap screen has no Timeline mounted, and a clip read there would return an empty list that
looks like zero clips), then performs that cycle, then captures the revision, status and project-file
baselines *after* the reopen. That is not a shortcut around the app - it is the path a user takes - and
as a side effect each row starts from state proven to be on disk, at `rev 0` of a fresh session.

| row | what a real run must show |
|---|---|
| `g6-prefix-freeze` | protect clip 1 and pin clip 3, regenerate longer: `Kept unchanged` equals the pinned clip's end frame read from the pin label, the first four clips are identical, `Changed: N removed, M added` equals the counted diff, one revision, the autosaved file changed, and after Close+Open the prefix, the lock and the pin all survive at `rev 0` |
| `g6b-partial-pin-freeze` | extend that pin by one frame through the frame inputs: two pins listed, the overlap marker and `PIN_PARTIAL_NOTE` render, and the frozen prefix after regenerating reaches **past** the pinned range end, i.e. a pin freezes every clip it touches, not the typed frames |
| `g7a-noop` | same style and target on an untouched tail (needs ≤ 25 clips): headline `already matches`, revision unchanged, still clean (`dirty` false: the no-op deliberately skips autosave and refresh), file byte-identical, every clip unchanged |
| `g7b-shortage-footage` | an over-long target with a small tail: `shorter than requested` with the reason *not enough usable footage* (`InsufficientCandidates`), achieved below target, one revision, autosaved |
| `g7c-shortage-batchlimit` | a 26..49 clip tail with a longer target: reason *the edit reached its per-run clip limit* (`BatchLimit`); needs a matched-rate fixture with enough usable material, because the cap has to be what stopped it rather than the footage |
| `g7d-batchlimit-refusal` | walk the tail up with real Source Monitor appends (manual appends carry no batch cap, so this needs no long fixture, no cache manipulation and no write trap): at exactly 50 clips and again at 51, an over-cap regeneration shows the `regen_failed` banner saying the timeline is unchanged, no completion view, revision, `undo:`/`redo:` flags, clip list, project file hash and write time all identical. Which cap branch fired is **not** claimable: `regen.rs` refuses a tail over 50 and a 50 clip tail with a budget in separate branches and `jobs.rs` maps both, plus `TimelineNotContiguous`, `AnchorOffFrameGrid` and `ClipIdInUse`, onto the one code `regen_failed`. The split alternative is not used at this commit because the manual step is the clip-length gcd (`Timeline.tsx`), which on a uniform plan leaves no playhead position strictly inside a clip; it would need either two distinct clip lengths or PR #61 |
| `g7e-below-anchor` | protect the last clip, target 1 s: `Failed` with `regen_target_too_short`, nothing changed, then the anchor released through the UI |
| `g8-cancel-analysis` | a fresh import per attempt (a cached analysis report returns instantly and leaves no window), press the real Cancel once the DOM percent reaches `(media-1)*90/media`, which proves the last media's FFmpeg is running, then require a genuine `Cancelled` with revision, clip list, file hash and write time unchanged and no `.project.json.*.tmp` sibling |
| `g9-applied-unsaved` | set the read-only bit on this run's own `project.json`, submit one regeneration, require `Failed` + the `applied_unsaved` banner with `autosave_failed`, revision advanced by exactly one, status `unsaved changes`, the timeline showing the applied plan, the file byte-identical and no temp sibling; then clear the bit, press the real Save, require `saved` with a changed hash, and prove the applied plan persists through Close+Open |
| `g10a-undo-redo-generation` | Undo and Redo disabled while a generation is in flight, then one Undo reverting the whole plan, one Redo restoring it, each its own revision, autosaved |
| `g10b-undo-redo-protection` | one Protect is one revision; Undo removes the lock, Redo restores it |
| `g10c-undo-redo-pin` | one whole-clip pin is one revision; Undo drops the pin, Redo brings the identical list back |

Three harness facts are load-bearing and are asserted rather than assumed. The Custom-duration input
only exists after its radio is selected. Both it and the pin frame inputs are React controlled (the
frame inputs carry no `type` attribute at all), so values go through the native input setter plus an
`input` event and are read back from the DOM before any submit is trusted. And before each submit the
run presses the real `Back to options`, because an unacknowledged result keeps the submit gate closed.
A submit that produces no job line is a failure, not a silently skipped scenario.

Two tail states are dead ends the harness has to leave on purpose, and the routes out are all real
clicks. At exactly 50 clips with no anchor, `max_adds` is 0, so every longer target is refused and no
shorter one exists; `Shrink-To-Initial-Tail` escapes by anchoring the first clip and asking for exactly
three seconds, which is precisely one Highlight clip (`floor(3*num/den)` frames), so the budget becomes
zero and the tail is replaced with nothing. Past 50 clips even that is refused (the over-cap branch is
checked first), so `g7d` walks back under the cap with real `Shift+Delete` ripple deletes before the
later rows plan again.

## Required gaps: BLOCK and SKIP rows

These rows are part of B acceptance and cannot pass with the product as it stands. They are recorded in
every ledger, and they keep `acceptance_complete` false. The pure tests are named at their own layer:
they cover the rule, not the GUI, and are never reported as a GUI pass.

- `g6-s-pinned-tail` — **SKIP, no user path.** `pinModel.ts:99` refuses a range past the timeline end
  and a whole-clip pin always anchors the clip it touches, so the tail can never be capped by a pin
  that starts beyond the frozen prefix. Hand-crafting a `project.json` to reach it would also point
  `proxy_path` at cache directories that no longer exist, so the job would die at
  `one_tap_no_media`/`regen_no_candidates` before planning. Rule coverage:
  `crates/aero-planner/tests/regeneration.rs::a_pin_in_the_empty_tail_caps_the_timeline_with_an_exact_shortfall`.
- `g9-retry-refresh` — **GAP, not reachable through any existing GUI action or disposable fixture.**
  `OneTap.tsx` renders the `Retry refresh` button only when `refreshFailed` is set, and `refresh()`
  does nothing but `getState`, which cannot fail on a project the host is holding: `get_state` fails
  only with `no_project` or a poisoned mutex, and its one content-fallible step (`timeline_view`) runs
  the identical source-mapping calls the core validator already ran on every entry into state, so
  open state cannot fail it. A job cannot even start if that read would fail (`start_one_tap` and
  `start_regeneration` both call `timeline_view` at submit time), and a failed autosave leaves the
  state readable, which is why the write trap cannot produce this row either. The product also has no
  user-facing manual Refresh at all (`App.tsx` offers New / Open / Save / Save As / Close / Undo /
  Redo), so whether "retry a failed state refresh" is even a B requirement is an owner decision, not a
  harness gap. The run therefore proves the *call path* (the same store refresh the button would
  re-invoke) and its observable effect, and asserts that no `Retry refresh` button appeared. The
  banner, the button and a re-invocation after a failed refresh stay unproven and uncovered; there is
  no test at any layer for them.
- `g8-cancel-regenerate` — **SKIP, unreproducible window.** `start_regeneration` reuses cached reports,
  so a Regenerate cancel has a millisecond-scale window. `publish_applied` is shared, so the
  terminal-ownership rule is proven once on the cold One Tap generation and deliberately not claimed
  twice. If an attempt loses the race and settles `Done`, that observation is recorded (with the
  `Cancel was requested, but the job had already finished` note) and the row still needs a genuine
  `Cancelled` to pass.
- `g7b` and `g7c` are **fixture-conditioned**: `InsufficientCandidates` needs the candidate pool to be
  smaller than `max_adds`, the clip-limit shortfall needs a 26..49 tail and enough material that the
  cap, not the footage, is what stopped it. Which of them a given set of footage can drive is only
  known from the run, and each row the footage cannot reach is BLOCKed with the observed clip counts —
  never clicked through and never logged as a pass. The over-cap **refusal** (`g7d`) has no such
  prerequisite: uncapped manual appends reach 50 and 51 clips in any matched-rate project with one
  imported media. Planner rule coverage sits at its own layer:
  `crates/aero-planner/tests/regeneration.rs::mixed_rates_land_exactly_and_undersupply_is_reported_not_padded`,
  `::stale_invalid_and_limit_failures_change_nothing` and
  `crates/aero-planner/tests/planner.rs::batch_limit_is_an_explicit_shortfall`.
- Groups 1-5 keep their own gaps in the controls report: the frame-grid `failed` notice, the
  `Retry frame rate` button and the superseded-generation race (`rateState.ts`) have no deterministic
  non-invasive native trigger and are genuine gaps, not script work. An optional test seam for those
  was scoped and **is not implemented and not authorized by anything in this PR**.

## Rows that must not be counted as reachable

Two rows earlier packets offered as the partial coverage that makes the SKIPs tolerable cannot render
at all, so they are excluded from every ledger column except GAP. Anything that "passes" them is
reading a state the product can never enter:

- **unsupported or malformed rate disables the frame inputs, with a live project.** The New Project
  list is exactly `pinModel.SUPPORTED_RATES`, which is exactly `FrameRate::ALL`, and the host reports
  the rate through a closed serde enum; a file with a bad rate or mapping is refused at open and never
  becomes open state. So `status === 'known'` always yields a grid and there is no open project whose
  frame inputs are disabled for a bad rate.
- **the `none` variant of the frame-grid notice** (`FRAME_GRID_UNKNOWN`). Every `resetRate(null)` is
  followed synchronously by the `loading` dispatch before any commit, so `none` never renders with a
  project open.

The `loading` text is the only natively observable notice in that family and it lasts one IPC round
trip: opportunistic observation only, never a required row. Still reachable in group 5 (its PR, not
this one) are the authoritative grid after reopen and no-stale-rate across a fixed A to B lifecycle,
both of which need a falsifiable non-`30000/1001` matched-rate fixture. Two further labelling rules:
the `staleNote` banner about a job whose project closed is superseded *job* handling and must never sit
in the same ledger row as the rate-generation race, and the initial One Tap summary line prints the
raw enum tag (`(shortfall: BatchLimit)`) where the regeneration path prints a sentence; that is a
product-text decision for the owner, not something this harness hides or works around.


## Not covered

Nothing in groups 6-10 is covered yet, because no run has executed. Beyond the gaps above this
harness does not cover: `TimelineNotContiguous`, `AnchorOffFrameGrid`, `TargetInsidePin`,
`ClipIdInUse`, stale-revision and sequence-rate-mismatch rejections (no legitimate UI action reaches
them; planner tests do); the `refresh_failed` path; Quick Adjust (a later milestone, after genuine B
acceptance); and any render/export outcome — regeneration rows assert state, not encoded media.
Product bugs found while running are not folded into this scripts PR: they get their own focused PR.

## Boundaries

Real source media is read-only: it is opened by the application and probed read-only, never written,
and its paths, names, sizes and hashes stay out of `run.log` and `run-summary.json` (sources appear as
`source-1`, `source-2`, ...). The length-and-mtime guard for every supplied source is re-checked at the
end of the run. The write trap only ever arms on a file inside this run's own directory and is
disarmed before anything else happens, including cleanup, because a read-only bit makes deletion fail.
A final sweep guarantees no read-only attribute survives in the run root. The harness never touches
another worker's worktree, target dir, evidence tree or CDP port.
