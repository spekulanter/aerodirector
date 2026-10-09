# B native GUI acceptance: tail regeneration (groups 6-10)

`scripts/native-ui-b-regeneration.ps1` drives the real Tauri AeroDirector shell on Windows 11 the way a
user does, for the tail-regeneration half of B acceptance: the protected and pinned prefix, the batch-cap
refusals and the shortage reasons, cancellation, the applied-but-unsaved state, and undo/redo. It never
calls a backend command, never mutates project state except through clicks and keystrokes, and never
takes a screenshot.

- **Buttons and native dialogs:** UI Automation, scoped to the WebView2 document so title-bar buttons are
  never pressed. The native Open/Save dialogs are driven by control id, not caption, so they work in any
  locale.
- **Observation and DOM events:** the WebView2 CDP endpoint (runtime-only debug port) reads the live DOM
  and dispatches real events into the real React handlers.
- **Windows PowerShell 5.1:** no new dependencies; the file stays pure ASCII.
- **Groups 1-5** (One Tap to editable timeline, submit gates, protect toggle and lock, whole-clip pin,
  authoritative frame grid after reopen) belong to `scripts/native-ui-b-acceptance.ps1` in its own PR.
  Full B acceptance needs both scripts *and* every gap below closed. **No group in either script has
  executed proof yet: this harness has never been run against the application.**

## Running

```powershell
# A GUI run. -Command, not -File: powershell -File passes "a,b" as ONE string, so a
# [string[]] parameter would silently receive a single source and the run would be
# refused. The two pins are mandatory and are verified, together with a clean
# tracked tree, before anything is created, built, launched or imported (exit 2).
powershell -NoProfile -ExecutionPolicy Bypass -Command "& '.\scripts\native-ui-b-regeneration.ps1' `
  -SourcePath @('<clip1.mp4>','<clip2.mp4>','<clip3.mp4>','<clip4.mp4>','<clip5.mp4>') `
  -ExpectedHead <40 lowercase hex> -ExpectedScriptSha256 <64 lowercase hex> `
  -ExpectedExeSha256 <64 lowercase hex>   # mandatory whenever -ExePath is supplied `
  -CdpPort 9361 -TargetDir C:\dev\<worktree>\target-windows `
  -RunBase C:\dev\aerodirector-reviews\b-gui-regeneration\runs `
  -BuildTimeoutSec 2400 -MaxRunMinutes 360"

# App-free harness self test only (no application, no build, no media, no GUI, and no
# pins required because nothing is attributed to a review):
powershell -File scripts\native-ui-b-regeneration.ps1 -SelfCheck `
  -RunBase C:\dev\aerodirector-reviews\b-gui-regeneration\selfcheck
```

`-ExpectedExeSha256` is mandatory whenever `-ExePath` is supplied: without it the pins attest to the script
and the checkout while the application under test could be an older build, another branch or an unreviewed
local change. When this run builds instead, the binary is bound by a provenance chain recorded at build time
(`build_started_utc`, `build_finished_utc`, the validated head and blob, the SHA-256 of each build log and
of the produced executable). That is not a reproducible-build claim; it is what lets a ledger name which
binary ran against which validated source. `acceptance_complete` requires one of the two.

The tracked-tree check runs a **real git invocation** whose exit code and stderr are read, not discarded: an
empty stdout with a nonzero exit is a refusal, never a clean tree. This worktree's `.git` is a file whose
`gitdir` is a WSL path that Windows `git.exe` cannot resolve, so the harness translates it
(`/mnt/c/dev/x` becomes `C:\dev\x`) and invokes git with `--git-dir`/`--work-tree`, cross-checking the
result against the git-free read of the same worktree. If git still cannot verify the tree, the only
alternative is `-TreeAttestation <file>`: a JSON attestation that is **verified, not trusted** - its head
must equal `-ExpectedHead`, its `script_sha256` must equal both the pin and the live hash of the bytes this
run would execute, `git_exit` must be 0, `porcelain_empty` must be true with `porcelain_digest` equal to the
SHA-256 of the empty string, the worktree must match, and `issued_utc` must be within
`-AttestationMaxAgeMinutes` (default 240) and not in the future. There is no silent fallback: unverifiable
provenance exits 2.

Refusals are deliberate and side-effect free: a missing or malformed pin, a bad
argument, or a non-empty supplied `-RunRoot` all print `PIN REFUSED` / `INPUT REFUSED`
and exit `2` **before** the run directory exists. Verified offline at this head: two
existing files as sources plus no pins gave exactly the two `PIN REFUSED` lines, exit 2,
empty stderr, and no directory created.

At least two `-SourcePath` files are required, and **every cancellation attempt consumes one more** (see
group 8), so five sources give three attempts. Arguments are validated before any side effect: port range,
positive targets, sane timeouts, `-MaxCancelAttempts`, `-MaxRunMinutes`, absolute redirection-free run
paths, and the existence of every source. Execution is bounded per step and overall: each build step has
`-BuildTimeoutSec` (a cargo waiting on another worker's target-dir lock would otherwise block forever) and
stops only its own process tree on expiry, the CDP connect and every send and receive have their own
timeout, and `-MaxRunMinutes` is a whole-run deadline whose expiry BLOCKs the remaining rows with the
reason instead of cascading through twenty generation timeouts.
Output goes to a unique `run-<stamp>-<pid>` directory with `run.log`, `run-summary.json`,
`app-stdout.log`, `app-stderr.log` and `app-liveness.log`. **An explicitly supplied `-RunRoot` that
already exists and is not empty is refused (exit 2)**, because the write trap, the read-only sweep and
`-CleanRunDir` must never be pointed at somebody else's evidence. Pass a `-CdpPort` and a `-RunBase` no
other worker uses: the run stops only processes it launched itself (see Boundaries), and the accepted A0
harness keeps its own defaults. The liveness plumbing is copied from that reviewed A0 harness on purpose:
a dead application and a missing button look identical through UIA and CDP, so every failure names the
exit status and the last moment the app was certainly alive. Shared plumbing was not extracted into a
library, because the A0 files are frozen review evidence.

## Proof contract

**Effects first.** An applied and refreshed result auto-navigates to Studio (`OneTap.tsx:66-73`: applied
+ refreshed + watched in flight), and `App.tsx` mounts exactly one screen, so the One Tap result block is
unmounted within one IPC round trip of `Done`. Every row therefore proves itself from Studio-side state:
the revision delta, the clip-list fingerprint (persisted clip id, media id, exact duration, protection
lock), the pin list, the status line, and the project file's hash and write time. `Plan-Diff` derives the
identical-prefix length, removed and added counts from two real clip lists, and `Classify-Shortfall`
derives which limit bound from counts alone (`max_adds = 50 - tail`, `budgetClips = floor(budget/cap)`),
so no row depends on a sentence that may already be gone.

**The result block is corroborating, and its capture is disclosed.** Before each submit the harness
installs a passive `MutationObserver` that snapshots the One Tap screen's own render (job line and kind,
banners, `[role=status]` block, plan summary, cancel note) into a page property, and reads it back after
the terminal state. It is a camera on the real DOM: it changes no product state, answers no IPC call and
alters no behaviour. Rows that need a product-only number (kept-frames text, shortfall sentence) use it
as corroboration; when the capture holds nothing they say so in `run-summary.json` and fall back to the
count-derived proof instead of inventing a value. A captured sentence that *disagrees* with the
count-derived classification fails the row.

Assertions never scan `document.body.innerText` for a message: `.visually-hidden` is clip-based, so every
explainer is permanently present in `innerText`. Import completion is read from the Import screen's own
job element and requires the job id to grow, and the banner probe covers both containers - the screen and
the document level, where a store error renders (`App.tsx`). Disabled controls are read from the control's
own `disabled` flag, and observation fields are named for what they hold.

An applied result's terminal state may also be inferred from the auto-navigation itself (Studio visible
while this run's generation was in flight), recorded in the summary as
`terminal_inferred_from_navigation`. That inference is sound only because the product navigates for one
reason - an applied and refreshed result watched in flight - and it is recorded as an inference, never
reported as a sampled `Done`.

A failed DOM read is never treated as an empty timeline: `.TimelineClip` renders `[]` when the timeline
really is empty, so a null read fails loudly instead of becoming a zero count that later arithmetic
silently inherits.

**Errors are accounted everywhere, and nothing is forgiven by pattern.** There is no global list of benign
error text. A record is expected only at the exact call that provokes it - `Invoke-ExpectedProbe` removes
precisely the records its own probe added (the free-port TCP connect, CDP target discovery, the
`Get-Command` and `Get-FileHash` lookups) and stores them in the summary. Everywhere else a record fails the
row that was open, or the run when it was raised between rows: `Begin-Group` judges the span since the last
row closed instead of clearing it, so the fixture phase, the imports and the initial plan cannot lose an
assertion silently. The fixture phase and the initial plan sit inside the `fixture-rate-prerequisite` row
for exactly that reason.

**Errors are accounted per row.** The run executes under `$ErrorActionPreference = 'Continue'`, where an
error inside an `Assert` argument silently deletes that assertion while the row still reads PASS. So each
row's own error records are judged when it closes: everything except a short explicit benign list (the
free-port probe's refused TCP connect, CDP target discovery retries, an absent `git`) fails that row, the
messages are redacted and stored, and the run's exit code and `acceptance_complete` also require zero
unexpected records. The source-immutability witness runs from the bootstrap `finally`, so a `Fatal`, an exception or the run
deadline cannot skip it; a witness that could not be performed (no source registered, or a source that
cannot be re-read) is recorded as not performed and fails the run rather than passing quietly, and
`acceptance_complete` requires it to have been performed and to have succeeded. A run deadline can block
rows but can never turn a BLOCK into a PASS, and it never suppresses the witness. A dead observation channel
is sticky: once the CDP channel fails, every later call
throws the named failure instead of returning null and looking like a missing control.

**Ledger.** `run-summary.json` carries every required row as `PASS`, `FAIL`, `BLOCK`, `SKIP` or `NOT_RUN`
(there is no separate GAP state; the permanent gaps are `BLOCK`/`SKIP` rows), plus `acceptance_complete`.
Rows start as `NOT_RUN`, so a run that died early can never read as a pass. Precedence inside a row is
FAIL > BLOCK > SKIP > PASS, a recorded FAIL is never downgraded, a `BLOCK` raised after a row closed
still writes its own row, and a prerequisite failure marks every untouched row `BLOCK` and stops the run.
`acceptance_complete` needs exit 0, an application that actually ran, zero required gaps, **the pins
verified** (head and this script's own SHA-256 equal to `-ExpectedHead`/`-ExpectedScriptSha256`, tracked
tree clean) and zero unexpected runtime error records. Exit `0` means complete, `1` a failure or error,
`3` incomplete, `2` a refused input, pin or run root. The summary also records the executed script's
SHA-256, its git blob, the repo head and whether the worktree was clean, so a ledger is attributable to
exact bytes.

If the host rejects an action with `stale_revision`, `no_project` or `media_changed`, the row acted on a
view that no longer matches the open session: the row is `BLOCK`ed with that reason, its remaining
assertions are not evaluated (they would measure the harness's own race), and it is never counted as a
pass. There is no row that treats `stale_revision` as an expected outcome, and none that claims a
cross-project edit was prevented by a guard - the protection today is the `Rev(0)`-on-open invariant, not
an identity check.

## Rate prerequisite (this decides whether any row can run)

The planner lattice needs the project sequence rate to equal the footage rate. Both come from source: the
analyzer only proposes exact 3, 5 and 8 second windows (`crates/aero-analysis/src/lib.rs`) and the planner
requires each window to be at least one lattice step (`crates/aero-planner/src/lib.rs`), with
`M = b/gcd(a,b)` source frames per step for `a = src_den*seq_num`, `b = src_num*seq_den`. A drop-frame
source in an integer-rate project makes `M` far larger than 8 seconds of source: 29.97 footage in a 48/1
project needs 625 source frames (20.85 s), so **every candidate dies** and One Tap returns
`one_tap_no_candidates`, a regeneration `regen_no_candidates`. That is a fixture error, never a product
result.

The harness probes every source read-only with `ffprobe` (`r_frame_rate` only) and creates the project at
the rate they agree on; an explicit `-SequenceRate` that contradicts the footage blocks every row before
anything launches. After the import the gate is checked again against what the product itself displays
per media (`N frames · num/den fps`), and the per-media lattice step is recorded. On any mismatch
`fixture-rate-prerequisite` is `BLOCK` and every remaining row is marked `BLOCK` rather than clicked
through - including the rate-independent ones, because a fixture that cannot plan proves nothing about
regeneration. If no source sits at a rate the modal offers, the matched-rate fixture does not exist.

## Navigation reality, which decides the shape of every row

Verified against `f9599f1` source, not assumed:

- `Studio.tsx:26-36` renders a `Home` button **only** in its `state === null` branch; the project-open
  branch (`:38-66`) has exactly one `setScreen`, at `:57`, and it goes to `QuickAdjust`, whose own `Back`
  returns to Studio. The TopBar (`App.tsx:31-45`) offers New, Open, Save, Save As, Close, Undo, Redo - no
  Home and no One Tap. `Home` is also the only route to the Import screen.
- So with a project open there is **no in-session route back** to One Tap, and an applied generation is
  what puts you on Studio. The only legitimate way to run a second generation is the real cycle:
  `Close` → the no-project Studio state → `Home` → `Open` (native dialog) → `One Tap`. A fresh import
  needs the same trip. Whether the product should offer a direct affordance is an owner decision recorded
  separately (`post-landing-f9599f1/studio-regeneration-entry-scope.md`); nothing here implements it and
  nothing here assumes a future PR.
- This is the base's behaviour, not a permanent product fact: a Studio entry affordance is proposed
  separately (PR #64) and is **not** in this base, so nothing here assumes it. If it lands, the cycle can
  be shortened in a later focused change; until then the close/reopen trip is the only user path.
- The cycle waits for the **committed** post-open state, not for `busy` to clear: `busy` is one shared
  flag and can go false while an Open is still in flight, so the harness waits for the session-derived
  status line (project path + `rev N` + a save state) and refuses to stage while a job is still in flight
  (`project_open` cancels all jobs, which would otherwise orphan one silently).
- Baselines are captured **after** the reopen. A reopened project restarts at `Rev(0)` with no undo
  history: `ProjectSession::open` (`crates/aero-api/src/lib.rs:598-633`) never reads a revision -
  `ProjectFile` does not persist one - and builds the branch with `Branch::new`, whose head is `Rev(0)`;
  `apps/desktop/src/main.rs` test `command_reopen_preserves_timeline_and_revision` asserts exactly that
  (timeline preserved, `revision: Rev(0)`, `can_undo/can_redo` false). Undo/redo rows therefore run inside
  one session, with no cycle between them.

| row | what a real run must show |
|---|---|
| `g6-prefix-freeze` | protect clip 1 and pin clip 3, regenerate longer: the identical leading run is exactly 4 clips (it ends at the pinned clip), every later clip differs by id/media/length/lock, `removed` and `added` equal the counted diff, one revision on the staged baseline, the autosaved file changed, and after Close+Open the prefix, the whole applied plan, the lock and the identical pin label survive at `rev 0`. The captured `Kept unchanged: N frames` must equal the pinned clip's end frame when the capture holds it |
| `g6b-partial-pin-freeze` | extend that pin by one frame through the frame inputs: two pins listed with exact labels, the overlap marker and `PIN_PARTIAL_NOTE` render, the pin is one revision, and after regenerating the identical leading run grows to 5 clips - one past the fully pinned clip, so a pin freezes every clip it touches, not the typed frames |
| `g7a-noop` | same style and target on an untouched tail (needs ≤ 25 clips, since reproducing n clips needs `n ≤ 50 - n`): headline `already matches`, **no** auto-navigation (nothing was refreshed), revision unchanged, still clean (`dirty` false: the no-op deliberately skips `publish_applied`, autosave and refresh), file byte-identical including mtime, every clip unchanged |
| `g7b-shortage-footage` | an over-long target on a small tail: the whole tail replaced, `added < max_adds` and `added*cap < budget` (the plan really fell short), one revision, autosaved; classification `footage` from counts, corroborated by the captured reason when available |
| `g7c-shortage-batchlimit` | a 26..49 clip tail with a longer target: `added == max_adds == 50 - n`, `post == added` (no anchor, so the tail is replaced), `added*cap < budget`, one revision. Needs a matched-rate fixture with enough material; otherwise `BLOCK` with the observed counts |
| `g7d-batchlimit-refusal` | a 49-clip **control** first (uncapped `E` appends; the same submit must succeed there, replacing the tail with exactly `max_adds = 1` clip and advancing one revision), then refusals at exactly 50 and at 51 clips: `Failed` with `regen_failed` and the message `the timeline is unchanged`, no completion view, revision, `undo:`/`redo:` flags, clip list, file hash and mtime all unchanged. Which cap branch fired is **not** claimable - `jobs.rs:922-934` maps both cap branches plus `TimelineNotContiguous`, `AnchorOffFrameGrid`, `ClipIdInUse`, every other `Plan` error and a few host faults onto that one code; the control is what attributes the refusal to the count. Then real `Shift+Delete` ripple deletes walk the tail back under the cap |
| `g7e-below-anchor` | protect the last clip, target 1 s: `Failed` with `regen_target_too_short`, revision, file hash and mtime unchanged, fingerprint unchanged, then the anchor released through the UI and saved |
| `g8-cancel-analysis` | a fresh import per attempt, and an attempt with no unused source left is refused before any submit (a cached report returns instantly, so there is no window), press the real Cancel once the DOM percent reaches `(media-1)*90/media` - `analyze_media` sets that value on the Regenerate path too, and media append in import order, so the threshold proves all but the last (cold) media finished - then require a genuine `Cancelled` (`jobs.rs` maps a `job_cancelled` error onto `JobState::Cancelled`) with revision, clip list, file hash and mtime unchanged and no `.project.json.*.tmp` sibling. The job kind is read from the product's own line and asserted, so the row says which job it cancelled |
| `g9-applied-unsaved` | arm the read-only bit on this run's own `project.json`, stage, submit a **different style** at the same target as the previous row (a no-op never reaches the autosave, so the trap would never fire): `Failed` + the `applied_unsaved` banner carrying `autosave_failed`, revision exactly one above the staged baseline, status `unsaved changes`, file hash and mtime identical, no temp sibling, no `Retry refresh` button, and on Studio a timeline that differs from the pre-trap one while the frozen prefix still matches. Then disarm, real `Save`, `saved` with a changed hash, and after Close+Open the **same fingerprint** as the applied plan at `rev 0` |
| `g10a-undo-redo-generation` | one Undo reverting the whole plan, one Redo restoring it, each its own revision, both autosaved. The in-flight Undo/Redo flags are recorded as an observation only and are **not** asserted - see the `g10a-inflight-lock` gap |
| `g10b-undo-redo-protection` | one Protect is one revision; Undo removes the lock (revision +1), Redo restores it (revision +1) |
| `g10c-undo-redo-pin` | one whole-clip pin is one revision and grows the list to the expected count; Undo drops it, Redo brings back the identical label list, each its own revision |

Three harness facts are load-bearing and asserted rather than assumed. The Custom-duration input exists
only after its radio is selected. Both it and the pin frame inputs are React controlled - the frame inputs
carry no `type` attribute at all - so values go through the native input setter plus an `input` event and
are read back from the DOM before any submit is trusted. Before each submit the run checks the form is
offered, because an unacknowledged result keeps `submitBlockReason` closed. A submit that produces no job
line is a failure, not a silently skipped scenario.

Two tail states are dead ends the harness leaves on purpose, always through real controls. At exactly 50
clips with no anchor `max_adds` is 0, so every target is refused; `Shrink-To-Initial-Tail` escapes by
anchoring the first clip and asking for exactly three seconds, which is precisely one Highlight clip
(`floor(3*num/den)` frames), making the budget zero so the tail is replaced with nothing. Past 50 clips
even that is refused (the over-cap branch is checked first), so `g7d` ripple-deletes back under the cap
before the later rows plan again.

## Required gaps: BLOCK and SKIP rows

These rows are part of B acceptance and cannot pass with the product as it stands. They are recorded in
every ledger and keep `acceptance_complete` false. Pure tests are named at their own layer: they cover the
rule, not the GUI, and are never reported as a GUI pass.

- `g6-s-pinned-tail` — **SKIP, no user path.** `pinModel.ts` refuses a range past the timeline end and a
  whole-clip pin always anchors the clip it touches, so the tail can never be capped by a pin that starts
  beyond the frozen prefix. Hand-crafting a `project.json` to reach it would also point `proxy_path` at
  cache directories that no longer exist, so the job would die at `one_tap_no_media`/`regen_no_candidates`
  before planning. Rule coverage:
  `crates/aero-planner/tests/regeneration.rs::a_pin_in_the_empty_tail_caps_the_timeline_with_an_exact_shortfall`.
- `g9-retry-refresh` — **BLOCK, not reachable through any existing GUI action or disposable fixture.**
  `OneTap.tsx` renders `Retry refresh` only when `refreshFailed` is set, and `refresh()` does nothing but
  `getState`, which cannot fail on a project the host is holding: `get_state` fails only with `no_project`
  or a poisoned mutex, and its one content-fallible step (`timeline_view`) runs the same source mapping
  the core validator already ran on every entry into state. A job cannot even start if that read would
  fail (`start_one_tap` and `start_regeneration` both call `timeline_view` at submit), and a failed
  autosave leaves the state readable, which is why the write trap cannot produce this row. The product
  also has no user-facing manual Refresh at all (`App.tsx` offers New / Open / Save / Save As / Close /
  Undo / Redo), so whether "retry a failed state refresh" is even a B requirement is an owner decision,
  not a harness gap. The run proves the call path (the same store refresh the button would re-invoke) and
  asserts that no `Retry refresh` button appeared. The banner, the button and a re-invocation after a
  failed refresh stay unproven and uncovered at every layer. The note says so whether or not `g9` passed.
- `g10a-inflight-lock` — **BLOCK, not observable through this UI.** That Undo and Redo are disabled *by
  the generation lock* cannot be distinguished here: every staged row reopens the project, which restarts
  it at `Rev(0)` with `can_undo`/`can_redo` false, so both controls are already disabled by the revision
  flags whatever `generationBusy` does, and reading them would pass even with the lock removed. With a
  project open there is also no route from Studio back to One Tap, so no undo history can exist between
  the reopen and the submit. The gate itself (`busy || generationBusy || !can_undo`, `App.tsx`) has no test
  at any layer. An earlier head asserted this and the assertion was vacuous; it is withdrawn rather than
  kept as a pass.
- `g8-cancel-onetap` — **SKIP, needs a second project.** The executed cancel is a **Regenerate** cancel
  (the timeline is never empty by then), and the row records that kind from the product's own line. The
  One Tap variant needs an empty timeline *and* cold media in one session, i.e. a second disposable
  project with its own imports; this run keeps one project. The terminal-ownership rule it would test is
  shared (`jobs.rs` refuses to overwrite a terminal state) and is proven once on the Regenerate cancel,
  not claimed twice. If an attempt loses the race and settles `Done`, that is recorded with the
  `Cancel was requested, but the job had already finished` note, and the row still needs a genuine
  `Cancelled` to pass.
- `g7b` and `g7c` are **fixture-conditioned**: `InsufficientCandidates` needs the candidate pool smaller
  than `max_adds`, and the clip-limit shortfall needs a 26..49 tail with enough material that the cap -
  not the footage - is what stopped it. Which of them a given set of footage can drive is only known from
  the run, and a row the footage cannot reach is `BLOCK`ed with the observed counts, never clicked
  through and never logged as a pass. Rule coverage at its own layer:
  `crates/aero-planner/tests/regeneration.rs::mixed_rates_land_exactly_and_undersupply_is_reported_not_padded`,
  `::stale_invalid_and_limit_failures_change_nothing`,
  `crates/aero-planner/tests/planner.rs::batch_limit_is_an_explicit_shortfall`.
- Groups 1-5 keep their own gaps in the controls report: the frame-grid `failed` notice, the
  `Retry frame rate` button and the superseded-generation race (`rateState.ts`) have no deterministic
  non-invasive native trigger and are genuine gaps, not script work. An optional test seam for those was
  scoped and **is not implemented and not authorized by anything in this PR**.

## Rows that must not be counted as reachable

Two rows earlier packets offered as the partial coverage that makes the SKIPs tolerable cannot render at
all, so they are excluded from every ledger column. Anything that "passes" them is reading a state the
product can never enter:

- **unsupported or malformed rate disables the frame inputs, with a live project.** The New Project list
  is exactly `pinModel.SUPPORTED_RATES`, which is exactly `FrameRate::ALL`, and the host reports the rate
  through a closed serde enum; a file with a bad rate or mapping is refused at open and never becomes open
  state. So `status === 'known'` always yields a grid, and there is no open project whose frame inputs are
  disabled for a bad rate.
- **the `none` variant of the frame-grid notice** (`FRAME_GRID_UNKNOWN`). Every `resetRate(null)` is
  followed synchronously by the `loading` dispatch before any commit, so `none` never renders with a
  project open.

The `loading` text is the only natively observable notice in that family and it lasts one IPC round trip:
opportunistic observation only, never a required row. Still reachable in group 5 (its PR, not this one)
are the authoritative grid after reopen and no-stale-rate across a fixed A→B lifecycle, both of which
need a falsifiable non-`30000/1001` matched-rate fixture. Two labelling rules: the `staleNote` banner
about a job whose project closed is superseded *job* handling and must never sit in the same ledger row as
the rate-generation race, and the initial One Tap summary line prints the raw enum tag
(`(shortfall: BatchLimit)`) where the regeneration path prints a sentence - a product-text decision for
the owner, which this harness neither hides nor works around.

## Not covered

Nothing in groups 6-10 is covered yet, because no run has executed. Beyond the gaps above this harness
does not cover: `TimelineNotContiguous`, `AnchorOffFrameGrid`, `TargetInsidePin`, `ClipIdInUse`,
stale-revision and sequence-rate-mismatch rejections (no legitimate UI action reaches them; planner tests
do, and `regen_failed` cannot distinguish them anyway); `NoValidCandidates`/`regen_no_candidates` as a
deliberate row (there is no source-rule editor in the UI, so a pool cannot be emptied on purpose); the
`refresh_failed` path; Quick Adjust (a later milestone, after genuine B acceptance); and any render or
export outcome - regeneration rows assert state, not encoded media. Product bugs found while running are
not folded into this scripts PR: they get their own focused PR.

## Boundaries

Product text is redacted before it is logged or stored: known source paths and file names become
`<source-N>`; drive paths in either slash style, UNC paths and `file:///` URLs outside this run's own trees
become `<abs-path>`; a token ending in a media extension becomes `<media-name>`, which catches the tail of a
path containing spaces; and the import proof keeps only `Import Job N - <state>`. Kept trees are matched on a
separator boundary, and a kept prefix that is only a drive root is ignored, so a broad `-RunBase` cannot
switch redaction off. Run paths are whitelisted rather than blacklisted
(`^[A-Za-z]:\\[A-Za-z0-9._\\-]*$`), which rejects every cmd.exe metacharacter, and `Invoke-Cmd`
independently refuses a command line containing `%`, `^` or a backtick. That matters because a host `io` error names the file it failed
on, and the Import screen's own line is not covered by the path-free `jobs.rs` error table.

**The whole run root is private evidence.** `run.log` and `run-summary.json` carry no source path, name,
size or hash (sources appear as `source-1`, `source-2`, ...), but `app-stdout.log` and `app-stderr.log`
capture the application's and FFmpeg's own output, which normally includes absolute input paths, and the
disposable `project/project.json` holds the product's own absolute media paths. Those files stay in the
run root and are **excluded from anything published**; only the ledger, the gate logs and this document
are shareable. Real source media is read-only: opened by the application and probed read-only, never
written, with the length-and-mtime guard for every supplied source re-checked at the end of the run.

The write trap only ever arms on a file inside this run's own directory (full-path prefix check) and is
disarmed before anything else happens, including cleanup, because a read-only bit makes deletion fail; a
final sweep guarantees no read-only attribute survives in the run root, and the self-check's
outside-the-root probe writes under `-RunBase`, never `%TEMP%`.

Process cleanup is scoped twice and repeated: this run must have launched the application, and a candidate
must carry this run's exact port marker (digit-bounded) **and** be the launched process or a descendant of
it, recomputed from a fresh process snapshot for up to three passes so a WebView2 child spawned after the
first pass is still caught. Ownership comes from parent links, never from the port alone, so a foreign
worker on the same port is left alone; the same rule bounds the tree kill of a timed-out build step. A port match alone is not ownership -
if another worker holds the port, this run aborts at the port check and touches nothing of theirs. The
harness never touches another worker's worktree, target dir, evidence tree or CDP port, and it changes no
product file, dependency or A0 artifact.
