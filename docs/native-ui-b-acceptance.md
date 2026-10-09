# Native Windows B acceptance harness — controls (groups 1–5)

`scripts/native-ui-b-acceptance.ps1` drives the real Tauri shell on Windows 11 the way a user
does, for the **B controls slice only**: real-footage One Tap that produces an editable timeline,
the One Tap submission/eligibility/busy gates, clip protection with its visible lock and reopen
persistence, whole-clip pins with per-row unpin, and the authoritative pin frame grid after a
reopen. It is a distinct script from the accepted A0 harness and does not modify it.

- **Buttons and native dialogs:** UI Automation (UIA), scoped to the WebView2 document so title-bar
  caption buttons are never pressed.
- **Observation and DOM events:** the WebView2 CDP endpoint (runtime-only debug port) reads the live
  DOM and dispatches the real click/keyboard events the app itself listens for. Selection,
  protection, pinning and the frame inputs are all reached through the visible UI.
- **Never a backend call:** the harness does not invoke `window.__TAURI__`, `commands.*`, Tauri
  events, or React internals. Every claim is caused by a user action and read back from the DOM,
  the native dialog, the top-bar status, or this run's own saved `project.json` after a real reopen.
- **Windows PowerShell 5.1:** no new dependencies; the file stays pure ASCII (non-ASCII accessible
  names such as the pin en dash and the protected title marker are matched via `\u2013`/`\u00B7`).

## Scope and non-scope

This harness proves **groups 1–5** and nothing more. Tail regeneration, shortage/no-op,
cancellation, the applied-but-unsaved write trap and undo/redo of plans (groups 6–10) are a
separate regeneration harness and are recorded here as **not covered**. A green run of this script
is **partial B acceptance**, never the whole milestone; `run-summary.json` sets
`acceptance_complete: false` and lists `groups_not_covered = [G6..G10]`.

The A0 harness (`scripts/native-ui-smoke.ps1`, `docs/native-ui-smoke.md`) is frozen accepted
evidence; its blob hashes are part of the landed PR #60 record and this task must not edit or
re-run it. The plumbing here is a trimmed **copy**, not a shared library, for that reason.

## Running

```powershell
# Prebuilt exe + real read-only footage required. Names never logged (source-1, source-2, ...).
# Unique CDP port and a RunBase no other worker uses. -RunBase has NO default.
powershell -File scripts\native-ui-b-acceptance.ps1 -ExePath <aerodirector.exe> `
  -SourcePath <clip1.mp4>;<clip2.mp4> `
  -CdpPort <free-unique-port> -RunBase C:\dev\aerodirector-reviews\<task>\runs `
  -ExpectScriptSha256 <sha256 of the committed harness blob> `
  -ExpectRepoHead <full head sha>
```

Real-footage mode only: `-SourcePath` is required, because group 1 is a **real candidate success**.
A no-candidate or synthetic starved fixture must not produce a pass ledger — the run records a
`BLOCK` for group 1 and downstream groups rather than a fabricated One Tap pass.

`-RunBase` (or an explicit `-RunRoot`) is **required and deliberately has no default**. A baked-in
default silently points a new worker at some earlier task's evidence tree; the previous default named
a different task's directory. The resolved run directory must also be **empty**: if it already holds
files the run refuses to start rather than mixing two runs' evidence, which would make neither
attributable.

`-ExpectScriptSha256` and `-ExpectRepoHead` make a run **attributable to a commit**. The harness
hashes its own bytes at launch and refuses to start when they disagree with the expected committed
blob. Without that pin a result cannot be cited as acceptance: run 3 logged `repo_head=ec1c062` but
executed bytes that were not committed until after its launch, so its `64 PASS / 34 FAIL / 4 SKIP /
1 BLOCK` ledger is attributable to **no commit at all**. Note that `git.exe` on Windows cannot
resolve a WSL-created worktree (its `.git` is a file holding a `/mnt/c` path), so the harness records
`worktree_clean: unverifiable-from-windows-git`; the lease holder must confirm
`git status --porcelain` is empty from WSL at the same head before launching.

The `-CdpPort` default is unique to this task and is **re-verified free** with `Test-PortFree`
immediately before launch; a port already in use is a **pre-launch failure**, never a reason to stop
somebody else's process. `Cleanup` force-stops only the processes carrying this exact port (matched
with a digit boundary, so `936` can never claim this run's webview). The project and fixture
directories, `run.log`, `run-summary.json`, `app-stdout.log`, `app-stderr.log` and `app-liveness.log`
all land under a fresh `run-<stamp>-<pid>` directory in `-RunBase`, never in another task's tree.

### Wait bounds

| Parameter | Default | Purpose |
|---|---|---|
| `-GenerationTimeoutSec` | `1800` | Hard ceiling for one generation wait — a ceiling, not an expectation. |
| `-NoJobFailFastSec` | `120` | Fail fast as `no_job_started` when no `Submitting`/`Queued`/`Running` was ever observed. |
| `-StallFailFastSec` | `300` | Fail fast as `stalled` when an in-flight job stops changing state or progress **and** the app process burns no CPU. |
| `-MediaMetaWaitSec` | `120` | Bound on waiting for the media bin to report a non-zero frame count. |
| `-TimelineReadAttempts` | `3` | Attempts to read a parsable timeline snapshot before the read becomes its own FAIL. |

Run 3 waited its full 1800 s on a job that had already finished, burning 32 minutes of an exclusive
GUI lease. The ceiling stays for a genuinely progressing render, but the two fail-fast bounds now end
the pathological cases early.

## What run 3 proved, and what this revision changes

Run 3 (`run-20261009-034147-19408`) was **not** an acceptance pass and is attributable to no commit.
Its failures were harness-side, and each is fixed here. None of these required a product change, and
none is claimed as one.

1. **The generation had actually succeeded; the probe could not see it.** `OneTap.tsx` unmounts its own
   status panel when it applies a plan and auto-navigates to Studio (`disposition === 'applied'` plus
   a completed project refresh calls `setScreen('Studio')`). A probe that only matched
   `One Tap: (\w+)` in `body.innerText` therefore can never sample `Done` for a successful run, so it
   ran to the deadline and reported `state='timeout'`, `summary=''`. Two rows in the same block prove
   the plan *had* applied: the auto-navigation to Studio, and the revision advancing by exactly one.
   The probe is now success-aware — a terminal state, **or** Studio becoming visible after the job was
   seen in flight, reported as `navigated-Done` — and it also matches the `Regenerate:` label.
2. **The button was never disabled.** The double-click payload keys were named
   `enabledBeforeFirst`/`enabledBeforeSecond` while holding `b.disabled`, so `false` meant *enabled*.
   That inverted name led the first audit to conclude both clicks hit a disabled Generate and that no
   job was ever submitted. The keys are now `disabledBeforeFirst`/`disabledBeforeSecond`. They are
   also **no longer asserted on**: both samples are taken inside one synchronous tick, before React
   can re-render, so they cannot differ for any product behaviour, and a `.click()` on a `disabled`
   button is a browser no-op. They are recorded as context; the dedup proof is the revision step.
3. **An unchecked empty DOM read became `clips=0` and cascaded.** `timeline_after_apply` was `""`, and
   `if ($tl) { $clipCount = ... }` left `clipCount` at `0` with no assertion. Everything downstream
   was arithmetic on that zero: a `-1` clip selector, an expected length of `-1`, and 34 FAILs that
   described the failed read rather than the product. The read is now retried, asserted as its own
   row, and when it fails the clip-dependent rows are **blocked** rather than computed from a guessed
   zero — which also removes a vacuous pass, since with `clipCount = 0` an expected `length===0` is
   satisfied by an empty timeline.
4. **A PowerShell argument-mode bug aborted the run at G5.** In argument mode `+` is an ordinary
   token, not an operator, so `DomWait 'a' + $i + 'b' 12` passes five arguments and the literal `"+"`
   lands on `[int]$timeoutSec`. That is the recorded
   `Cannot convert value "+" to type "System.Int32"` which ended run 3 before group 5's core grid
   proof ran. It only fired there because earlier `Select-Clip` calls had no clip to click and
   returned early, masking it. Three sites were affected and all three are fixed; a second site was
   latent and would have fired on the next run. See `scripts/checks/`.
5. **The banner probe saw only part of the UI.** It queried `.Screen .ErrorBanner`, while an `ApiError`
   from the project store renders an `ErrorBanner` **outside** `.Screen`, at document level. Every
   "no error banner" row was therefore a claim about part of the UI. Both containers are now read and
   the ledger records which one matched.
6. **Coverage was inferable from a parameter.** The flow imports only `$sources[0]`, yet run 3's
   ledger carried `source_count=2`. `sources_used` and `sources_used_keys` are now recorded, and a
   multi-source plan is an explicit `SKIP` rather than an implication.
7. **`available_source_seconds = 0`** contradicted the same screen's earlier probe of 1359 frames at
   `30000/1001`, and the operands were never recorded, so the ledger could not distinguish a failed
   cast from a second read that saw `0` frames. Both raw reads and every operand pair are now
   recorded, the second read is bounded-waited, and a derived `0` **blocks** group 1 instead of
   falling through `FloorDiv 0/4` into a clamp that submitted a 6 s request and reported `PASS` for
   `set:6`. This is instrumented as a harness-side measurement gap; **no product gate is assumed or
   guessed**, and the root cause stays open pending the first instrumented run.

## The frame-rate fixture (why the rate matters)

Two hard prerequisites collide, and the harness resolves both explicitly instead of pretending:

1. **Planning needs a matched rate.** The analyzer only ever proposes 3/5/8 second windows; a
   sequence rate that is a whole number while the footage is drop-frame (e.g. 29.97 footage in a
   48/1 project) pushes the lattice step past 8 s and yields **zero** candidates — a fixture error,
   never a product refusal to report as acceptance. So the real-footage project adopts the rate the
   UI reports for the footage (`-ProjectRate auto`), and the run refuses to submit when the lattice
   step exceeds the cap, recording `BLOCK`.
2. **The grid proof needs a NON-default rate.** At the modal default `30000/1001` one frame is
   exactly `23 543 520` flicks — the same value the manual timeline path hardcodes as its fallback —
   and a single-clip timeline's clip-derived gcd equals the whole clip, so an exact `frames 0–N`
   pin label cannot distinguish the authoritative host grid from the fallback. Group 5's falsifiable
   proof therefore runs in a **disposable grid project** at `48/1` (one frame `14 700 000` flicks)
   built from a synthetic lavfi clip appended whole-clip: 48/1 has a source-frame multiple of 1, so
   any frame count lands exactly on the sequence grid with zero planner dependency.

When the owner footage genuinely sits on the fallback rate, the harness records that the real-
footage grid identity is **unfalsifiable at that rate** (a `BLOCK` with the arithmetic, not a pass),
and still proves the grid in the disposable project. It never infers a getter failure from a single
`flicks` label either: a `flicks` label is also the normal form for endpoints that are not whole
multiples of the grid.

## Assertions that matter (effect, not text)

Guards are proven by measurable effect plus a scoped element query, never by scanning
`document.body.innerText` for a message. `.visually-hidden` is clip-based, so every explainer and
grid notice is permanently present in `body.innerText` — a `.includes(...)` guard assertion would
pass with zero product behaviour.

- **One Tap submission is deduplicated by effect, not by a busy message.** The "wait for the running
  generation" string cannot render (the pending disposition takes over first), and the real dedup is
  a silent submit lock that returns nothing. So the run clicks `Generate` twice inside one JS
  evaluation tick and asserts **exactly one** applied plan and **exactly one** revision step. It
  records that a `disabled` button's `.click()` is a browser no-op rather than crediting the guard.
- **Eligibility gates use the renderable refusal strings** on `.ErrorBanner`, and now assert the
  **scope** as well as the text: the refusal must come from the in-screen banner (`scope=screen`), so
  an app-level store error carrying the same words cannot satisfy the row. "No banner blocks the
  submission" means no banner in **either** container — the in-screen one and the document-level one
  `App.tsx` renders outside `.Screen`. The submit control's real `disabled` state is still read back
  from the DOM.
- **The two busy gates are recorded as SKIP, not faked.** This build's navigation is strict: the
  `Home` button only exists on the empty Studio (no open project), the Import screen has no Back,
  and an applied-and-refreshed result auto-navigates to Studio. So no user action can put the One
  Tap form in front of a running importer (closing the project first swaps the banner to the
  no-project text), and an undismissed result cannot be revisited (a close/reopen cycle ends the
  job session). The run records both rows with these reasons instead of asserting unreachable text.
- **Protect/unprotect is per-clip pairing:** the `.TimelineClip-lock[aria-label="Protected clip"]`
  on the specific selected clip, the clip title's ` \u00B7 protected` marker, the toggle flipping to
  `Unprotect` from re-read host state, and a revision step of exactly +1 for each toggle. Reopen
  persistence re-reads the lock from the saved file and a genuine GUI reopen, cross-checked against
  this run's own `project.json`.
- **Pins are proven by the button label flipping** (`Pin clip range` ⇄ `Unpin clip range` on exact
  host-held range), the visible `frames a–b` row, per-row unpin by `aria-label`, and that an
  individual unpin leaves the other rows byte-identical. Refusals are read from the button
  `title`/`[role=status]` notice and must create **no revision**.
- **The authoritative pin grid** is claimed only for the pin path. The manual playhead/trim path is
  separately known to step the clip-length gcd on current main; the harness does not use a keyboard
  split or edge-trim as any pass condition and skips those explicitly (the grid fix is a different,
  not-yet-landed product change).

## Known gaps — recorded, not hidden

These are honest ledger rows, not acceptance. Each is reported as SKIP or BLOCK in `run-summary.json`
and must be excluded from any "B complete" claim:

- **Failed / stale sequence-rate getter and "Retry refresh".** No deterministic, non-invasive native
  trigger exists: every rate load follows a successful open, and the refresh-retry banner only
  renders when `getState` itself fails, which no UI action causes. Reaching `non-null rate + failed`
  would require injecting an error into the IPC layer. The read-only design judged that seam
  disproportionate for B and **did not authorize** building it, so the run keeps a reachable partial
  (unsupported-rate disabling, fixed-lifecycle reopen) and records the getter-failure rows as gaps.
- **In-place Open stale-playhead carry (C9).** Opening a second project through the top bar without
  Close keeps `Timeline` mounted, so a numeric playhead from the previous project can survive the
  switch. This is a pre-existing product defect owned by a separate fix task; the harness only
  **records** the repro into `run-summary.json` (`obs.c9_repro`) and asserts no PASS/FAIL on it.
- **Groups 6–10 (regeneration)** are not run here at all.

## Source immutability and privacy

Owner sources are strictly read-only and named only `source-1…`. Each source's length and write time
are captured before use and re-checked after the run; the booleans land in `run-summary.json`, never
the owner path, name, size, time or hash. The disposable grid fixture is the run's **own** lavfi clip
under the run directory, never owner media. No credential is read, logged or transmitted.

The witnesses are now **run-scoped and written by the harness itself**, as
`source-witness-<phase>-<run-dir-leaf>.json` inside this run's own directory. The previous design
wrote `witness-before.json` / `witness-after.json` into a **shared** directory with no run id, so a
later run overwrote an earlier run's before-witness, and run 3 lost its after-witness entirely when
its outer wrapper was cancelled — which left run 3's source immutability **unproven**, and left an
`after` file on disk that actually belonged to run 2. Because the harness writes both, no wrapper
lifetime can lose them. The after-witness is compared to the before-witness by **content hash**, not
just length and write time; owner hashes stay in the witness file inside the run directory and are
never committed, logged or published.

## Static gates

`scripts/checks/` holds gates that are **static only** — they parse, hash and diff, and never launch
the app, build, open a GUI or bind a CDP port. They are safe to run before any exclusive native GUI
lease is granted, and a reviewer should run them before cross-reviewing the diff.

```bash
bash scripts/checks/static-gates.sh            # everything, base defaults to origin/main
bash scripts/checks/static-gates.sh <BASE_SHA> # scope the diff check to another base
```

The suite checks: required files present; `.ps1` ASCII-only, BOM-free, LF-only, no tabs, no trailing
whitespace; the real PowerShell parser reports no syntax error (`parse-check.ps1`, parse only); the
argument-mode `+` scan; the scanner's own self-test against a deliberately buggy fixture; the frozen
A0 blobs by git object id; and diff scope — only this harness, its doc and `scripts/checks/` may
change, with no Rust, TypeScript, `bindings.ts` or dependency-manifest change.

`scripts/checks/ps-argmode-scan.py` exists because of defect 4 above. In PowerShell argument mode `+`
is an ordinary token, so `Some-Command 'a' + $x + 'b' 12` passes five arguments: the concatenation
silently splits, an `[int]` parameter receives the literal `"+"`, and a message parameter is
truncated. The scanner tokenizes the file with string bodies masked, tracks statement/expression/
argument mode across line continuations, and reports every `+` seen in argument mode. It found three
sites in the inherited harness — two with direct observational proof in run 3's own log (the
`timeoutSec` conversion error, and `PASS: native file dialog closed (` truncated six times) and one
latent site that had never executed.

`scripts/checks/selftest-argmode.ps1` is **deliberately buggy and must never be fixed or executed**;
the gate asserts the scanner reports a non-zero exit against it, so a silently broken scanner fails
the suite instead of passing everything.

## Not yet proven

This revision is a **static** recovery. No native run has been executed against it, so it carries no
B acceptance claim of any kind. Before a run: the exclusive native GUI lease must be granted
explicitly, the executed bytes pinned with `-ExpectScriptSha256` from the committed blob, the static
gates above green at that head, and an independent different-vendor review completed. Defect 7's root
cause stays **open** — this revision instruments it so the first run can answer it, and does not
assume a product-side explanation.

