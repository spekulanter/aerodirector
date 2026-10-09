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
# A VERIFIED PREBUILT exe is required: the in-run build route is refused, not
# merely discouraged. -ExePath and -ExpectExeSha256 are both mandatory, and so are
# -ExpectScriptSha256, -ExpectRepoHead and -CleanTreeAttestation. All are checked
# before any side effect, so a missing pin aborts without creating a run directory,
# generating a fixture, hashing media or launching anything.
# Source names are never logged (source-1, source-2, ...). -RunBase has NO default.
powershell -File scripts\native-ui-b-acceptance.ps1 `
  -ExePath              C:\build\target\debug\aerodirector.exe `
  -ExpectExeSha256      <64-hex sha256 of THAT exe> `
  -ExpectScriptSha256   <64-hex sha256 of scripts\native-ui-b-acceptance.ps1> `
  -ExpectRepoHead       <40-hex full commit sha> `
  -CleanTreeAttestation C:\evidence\<task>\attestation.json `
  -SourcePath           "<clip1.mp4>;<clip2.mp4>" `
  -CdpPort              <free-unique-port> `
  -RunBase              C:\dev\aerodirector-reviews\<task>\runs
```

`-SourcePath` accepts either one `;`-separated string (the only form
`powershell -File` can pass) or a real array. It is normalized **once**, by
`Split-SourcePaths`, into the canonical array that both validation and `Main-Flow`
consume, so the two can never disagree. An earlier revision split it only for
validation, which left `Main-Flow` handing `Test-Path` the literal
`clip1.mp4;clip2.mp4` and aborting with "source 1 not found" *after* fixture
generation. Only the **first** entry is imported (`sources_used=1`); a multi-source
plan is an explicit `SKIP`, never an implication.

### Two different pin families - do not conflate them

| Pins | Bind | Prove | Do NOT prove |
|---|---|---|---|
| `-ExpectScriptSha256`, `-ExpectRepoHead`, `-CleanTreeAttestation` | the **harness bytes** and the git tree it reads selectors from | which test code ran, from which head, on a clean tree | anything about the product binary |
| `-ExePath` + `-ExpectExeSha256` | the **launched product binary** | which build was driven | which source, or which UI `dist`, was compiled into it |

A correct exe sha256 identifies one file and nothing more. The exe-to-source and
exe-to-embedded-UI relations come **only** from build-time provenance recorded when
the binary was produced. For any pre-existing binary - including the one left in the
predecessor task's `target-windows` - that relation is **UNPROVEN** and must not be
asserted; see "Prebuilt-only route" below.

Real-footage mode only: `-SourcePath` is required, because group 1 is a **real candidate success**.
A no-candidate or synthetic starved fixture must not produce a pass ledger — the run records a
`BLOCK` for group 1 and downstream groups rather than a fabricated One Tap pass.

`-RunBase` (or an explicit `-RunRoot`) is **required and deliberately has no default**. A baked-in
default silently points a new worker at some earlier task's evidence tree; the previous default named
a different task's directory. The resolved run directory must also be **empty**: if it already holds
files the run refuses to start rather than mixing two runs' evidence, which would make neither
attributable.

`-ExpectScriptSha256` and `-ExpectRepoHead` make a run **attributable to a commit**. The harness
The harness hashes its own bytes at launch and refuses to start when they disagree with the expected
committed blob. Without that pin a result cannot be cited as acceptance: run 3 logged
`repo_head=ec1c062` but executed bytes that were not committed until after its launch, so its
`64 PASS / 34 FAIL / 4 SKIP / 1 BLOCK` ledger is attributable to **no commit at all**. That remains
true and no attribution is drawn from it here.

`git.exe` on Windows cannot resolve a WSL-created worktree (its `.git` is a file holding a `/mnt/c`
path), so the clean-tree proof cannot be produced in-process. It is **supplied** as the mandatory
`-CleanTreeAttestation` described below, and a dirty tree is **refused**. The harness no longer
records `unverifiable-from-windows-git` and no longer leaves that check to operator discipline.

### Port ownership (a previously false claim, now actually true)

An earlier revision of this document said an occupied port was "never a reason to stop somebody
else's process". **That was false, and an independent review proved it.** The pre-launch `Fatal`
threw into a `finally { Cleanup }` whose sweep force-stopped *every* `aerodirector.exe` /
`msedgewebview2.exe` whose command line carried the port - so aborting on a port another worker held
killed that worker's webview. A port-string match was being treated as ownership, and the tracked PID
list was dead code that `Cleanup` never read. The same sweep also ran after every other pre-launch
`Fatal`: a pin mismatch, missing ffmpeg, a missing source, a failed build.

Now:

- The port is guarded **before any side effect** - before the builds, before ffmpeg, before owner
  media is hashed - and again immediately before launch.
- `Cleanup` is gated on the launched process: a run that launched nothing owns nothing and stops
  nothing.
- Ownership is the **descendant tree** of the process this run launched, re-scanned at cleanup time
  (`Select-OwnedLeftovers`). The port string only corroborates; it is never the ownership test.
- Before attaching, the process **listening** on the port is resolved and must be inside this run's
  owned tree. Otherwise the run refuses to attach, because dispatching clicks and keystrokes into
  another application is not acceptance.

The project and fixture directories, `run.log`, `run-summary.json`, `app-stdout.log`,
`app-stderr.log` and `app-liveness.log` all land under a fresh `run-<stamp>-<pid>` directory in
`-RunBase`, created **exclusively** (`New-Item` without `-Force`, so a check-then-create race cannot
let two runs share one tree) and resolved to an absolute path first. Witnesses carrying owner
digests go to a `private/` subdirectory and are **write-once** (`FileMode.CreateNew`).

### Wait bounds

| Parameter | Default | Purpose |
|---|---|---|
| `-GenerationTimeoutSec` | `1800` | Hard ceiling for one generation wait — a ceiling, not an expectation. |
| `-NoJobFailFastSec` | `120` | Fail fast as `no_job_started` when no `Submitting`/`Queued`/`Running` was ever observed. |
| `-StallFailFastSec` | `300` | Fail fast as `stalled` when an in-flight job stops changing state or progress **and** the app process burns no CPU. |
| `-MediaMetaWaitSec` | `120` | Bound on waiting for the media bin to report a non-zero frame count. |
| `-TimelineReadAttempts` | `3` | Attempts to read a parsable timeline snapshot before the read becomes its own FAIL. |
| `-CdpTimeoutMs` | `30000` | Bound on a single CDP send, receive and websocket connect. Must be positive: an unbounded wait is what let a hung renderer hold the lease forever. |
| `-FixtureTimeoutMs` | `180000` | Bound on the one external subprocess this harness still starts (ffmpeg, for its own disposable grid fixture). Must be positive. |

`-TargetDir` was **removed** together with the in-run build route (see below).

### The build route is removed, not bounded: `-ExePath` is mandatory

Native acceptance requires a **verified prebuilt** executable. `-ExePath` and `-ExpectExeSha256` are
both mandatory, and `Resolve-ExecutionRoute` refuses the run in the parameter-validation block -
**before any side effect**, so no run directory is created, no fixture is generated, no owner media is
hashed and nothing is launched:

- no `-ExePath` -> `build-route-unsupported`
- `-ExePath` without a valid 64-hex pin -> `exe-not-pinned`
- pinned prebuilt exe -> `prebuilt-pinned` (the only accepted route)

Building in-run was **removed rather than made optional**. Calling it "optional" would have pretended
the route was bounded when it was not: `cargo build` and `pnpm install/build` ran with no timeout at
all inside an exclusive GUI lease, so a hung build held the lease indefinitely. And on PowerShell 5.1
a `.cmd` shim in a spaced path (`C:\Program Files\nodejs\pnpm.cmd`) cannot be quoted reliably
through `Start-Process -ArgumentList`, which joins elements **without** quoting - a function failure,
not an injection, but a real one. Failing closed is the minimal safe choice.

The one external subprocess that remains (ffmpeg, generating the run's own disposable grid fixture)
now runs through `Invoke-ArgvBounded`: a real `System.Diagnostics.ProcessStartInfo` with
`UseShellExecute = $false`, both streams read as tasks so a full pipe buffer cannot deadlock, and
`WaitForExit(timeoutMs)`. On expiry it kills **only** that process and its own descendants - re-scanned
by parentage and filtered to processes created after the call started - and never matches on a port
string or touches a foreign process. A `.cmd`/`.bat` shim is refused **categorically, before the
filesystem is consulted**, and `Format-Argv` quotes an element only when it contains spaces, after
every element has passed an allowlist that excludes every shell metacharacter and the double quote.
`cmd.exe` is no longer invoked anywhere in this harness.

### Mandatory attribution inputs

`-ExpectScriptSha256`, `-ExpectRepoHead` and `-CleanTreeAttestation` are **required**, and are checked
**first in `Main-Flow`, before any build**. A mismatch refuses to start rather than building
unattributable bytes that could overwrite `target-windows` and `dist`.

- `-ExpectScriptSha256`: exactly 64 hex, compared case-sensitively against this file's own bytes.
- `-ExpectRepoHead`: exactly **40 lowercase hex**. Prefix matching is refused - `-ExpectRepoHead f`
  used to accept any head starting with `f`, which is no attribution at all. PowerShell's `-eq` and
  `-match` are case-insensitive by default, so these comparisons use `-cne` / `-cmatch`.
- `-CleanTreeAttestation`: path to a JSON file produced from WSL at the same head:
  `{"head":"<40 hex>","porcelain_empty":true,"harness_blob_sha256":"<40 hex git blob id>","generated_at":"<iso8601>","porcelain_digest":"<sha256 of the porcelain output>"}`.
  `generated_at` and `porcelain_digest` are **required**: without them an attestation produced while
  the tree was clean still passes after a later edit at the same head. `harness_blob_sha256` is a
  misnomer inherited from the earlier design - the value is a **SHA-1 git blob id**, and the harness
  recomputes the blob id of the bytes it is actually executing and requires an exact match, so an
  attestation generated from an older manifest no longer passes. `git.exe` on Windows
  cannot resolve a WSL-created worktree (its `.git` is a file holding a `/mnt/c` path), so the
  clean-tree proof cannot be produced in-process; it must be supplied. A dirty tree is **refused**.
- `-ExpectExeSha256`: optional, ties a supplied `-ExePath` to the head instead of only recording it.

`obs.attributable` is recorded, and a run that is not attributable **cannot exit 0**.

Generate the attestation from **WSL, inside the worktree you will launch from**.
All five fields are required; the run is refused if any is missing or empty.

```bash
cd <the worktree you will launch from>
H=$(git rev-parse HEAD)                                   # -> -ExpectRepoHead, 40 lowercase hex
P=$(git status --porcelain)                               # must be EMPTY
test -z "$P" && CLEAN=true || CLEAN=false
B=$(git hash-object scripts/native-ui-b-acceptance.ps1)    # git BLOB id (SHA-1), not a sha256
PD=$(printf '%s' "$P" | sha256sum | cut -d' ' -f1)         # porcelain_digest
sha256sum scripts/native-ui-b-acceptance.ps1               # -> -ExpectScriptSha256
printf '{"head":"%s","porcelain_empty":%s,"porcelain_digest":"%s","harness_blob_sha256":"%s","generated_at":"%s"}\n' \
  "$H" "$CLEAN" "$PD" "$B" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > attestation.json
cat attestation.json
```

- `harness_blob_sha256` is a **misnomer kept for compatibility**: the value is a
  SHA-1 **git blob id**. The harness recomputes the blob id of the bytes it is
  actually executing and requires an exact case-sensitive match.
- `generated_at` and `porcelain_digest` are required because a clean-tree *claim* is
  not enough on its own: without a timestamp and a digest of the actual porcelain
  output, an attestation produced while the tree was clean would still pass after a
  later edit at the same head.
- `porcelain_empty: false` is **refused**.
- `-ExpectExeSha256` comes from a **different origin**: it is the sha256 of the
  prebuilt binary, recorded by whoever built it. Nothing in this recipe ties that
  binary to `$H`.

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


## Response to the independent review (all 7 blockers)

An independent different-vendor review of the first head of this branch returned **REQUEST CHANGES**
with 7 blockers. All 7 are addressed here. The review also correctly refuted a claim this document
previously made about port cleanup; that claim is corrected above rather than quietly deleted.

| # | Blocker | Resolution |
|---|---|---|
| B1 | An occupied-port abort killed a foreign process; ownership was never applied; `ownedPids` was dead code; the CDP target was never checked; builds ran before the port guard | Port guard moved **ahead of every side effect**; `Cleanup` gated on a launched app; ownership is a cleanup-time re-scan of the launched process's **descendant tree** (`Select-OwnedLeftovers`), port string corroborating only; the **listening** PID must be in that tree before CDP attach |
| B2 | User parameters reached `cmd.exe`, the lavfi filtergraph and the JS context **before** validation | All rates/paths validated at parameter time, before any work; `cmd.exe` string helper removed; external tools run as **argv arrays** through `Start-Process` with a per-element allowlist; JS values are **JSON-serialized** (`Js-Str`), never interpolated; the filtergraph is built from a validated rate |
| B3 | Failed revision and hash reads became phantom PASSes (`-1 -eq -1`, `'' -eq ''`) | `Test-RevValid` / `Test-RevDelta` / `Test-RevSame` gate **all 14** revision comparisons; a negative sentinel is never compared as proof; witness hashes go through `Compare-WitnessHashes`, which returns `unreadable` (a FAIL) for any empty or malformed digest |
| B4 | The CDP receive timeout was never enforced, so a hung renderer held the lease forever | `CancellationTokenSource(timeout)` plus a bounded `.Wait(ms)` on send, receive **and** websocket connect; expiry raises a distinct `cdp_unresponsive` |
| B5 | Provenance pins were optional, ran after the build, allowed prefix matching, and never refused a dirty tree | All three pins **mandatory** and checked **first**, before any build; head must be **exactly 40 lowercase hex** (case-sensitive); a WSL-produced clean-tree attestation is **required** and a dirty tree is refused; `obs.attributable` gates the exit code so an unattributable run cannot exit 0 |
| B6 | One Tap success was read from unscoped `body.innerText`, and terminal rows passed on Studio visibility alone | State and summary reads are **scoped to `.Screen .Home`** (the panel `OneTap.tsx` actually renders); the terminal-applied row requires Studio **and** revision +1 with both reads valid **and** a readable timeline with `n > 0`; the tautological summary branch is now a **BLOCK** |
| B7 | The scanner self-test accepted any non-zero exit, so a crash passed, and the fixture checked too little | `scanner-selftest.py` asserts exit code **exactly** 1 (and exactly 0 on clean, exactly 2 on missing/no-args), asserts the reported line set **equals** the fixture's `# BUG` set, asserts no `# OK` line is reported, and rejects a traceback. Expectations are derived from the fixture, so they cannot drift into agreeing with the scanner |

Also fixed from the review's non-blocking list: G3/G4 and the reopen-persistence rows are now gated on
a confirmed non-empty timeline (previously only editability was, which recreated the run-3 cascade);
the `reopen restores the applied timeline` row can no longer pass vacuously on `length===0`; the dedup
row **BLOCKs** unless both clicks are proven to have been dispatched on an enabled button, and the
revision is re-read after a settle window so a late second apply cannot hide; banner text is scrubbed
of absolute paths and long digests before it reaches `run.log` or `run-summary.json`; owner file
metadata reads use `-ErrorAction SilentlyContinue` so a locked file cannot print the owner path to the
error stream; the run folder is created atomically and witnesses are write-once in `private/`;
`groups_covered` is derived from the ledger instead of being a static claim; `cases_fail` counts FAIL
rows with `fail_fatal_events` reported separately; `ui_build_manifest` is labelled
`dist_on_disk_not_proven_embedded`; the fixture rate keeps its denominator; a fast job that navigates
before any poll is `navigated-unobserved`, not the contradictory `no_job_started`; consecutive CDP
read failures surface as `cdp_unreadable`; and stall detection sums CPU over the **owned tree**, not
just the parent, so decoder child work is not called a stall.

### Scanner fixes (kept proportional to the real bug)

The scanner's own defects were fixed rather than expanded into a general parser: hashtable
`key = expr` values are no longer misread as command calls (the `=` token kind was never matched, so
*every* hashtable assignment looked like an invocation); `write-output` was removed from the
expression leaders because a cmdlet's arguments **are** in argument mode; the call operator `& $sb`
is handled; backtick continuations now advance the line counter, so findings after one are anchored
correctly; and `*`, `/` and `-` are detected in the narrow `operand OP operand` shape, which keeps
native switches (`cmd.exe /d /c`), globs and negative-number arguments out of the results while still
catching `Select-Clip $n - 1`.

### App-free regressions

`powershell -File scripts\native-ui-b-acceptance.ps1 -SelfTest` runs **51** assertions covering B1-B5
and the privacy and atomicity fixes, and exits non-zero on any failure. It launches no app, builds
nothing, opens no GUI and never binds the product's CDP port; its only side effects are an ephemeral
loopback listener (to prove port detection) and one temporary directory (to prove exclusive
creation), both released before it returns. `static-gates.sh` runs it and fails the suite if it does.

The self-test found a real defect in its own subject during development: PowerShell's `-match` and
`-ne` are **case-insensitive**, so an uppercase 40-hex string passed as a valid commit sha and an
uppercase pin matched a lowercase head. Those comparisons now use `-cmatch` / `-cne` / `-ceq`.

### Reading the gate output

`static-gates.sh` prints a `gate verdict lines: pass=N fail=N skip=N` summary. **N counts verdict
lines, not independent gate cases**: the `parse-check.ps1` child and the `-SelfTest` child each emit
their own `PASS` lines into the same stream. An earlier revision of this branch reported "45 PASS" as
though it were 45 gates; it was 32 suite verdicts plus child output. Neither number is acceptance
evidence either way.

A gate that **could not run** is reported as `SKIP`, and the suite then exits non-zero with
`RESULT: INCOMPLETE`. A skipped parse is never a pass.

## Product facts this harness relies on (settled by `git show`, not by runtime observation)

These were requested by the review and are recorded so no reader has to take a comment's word for
them. They are **source facts at base `f9599f1`**; none of them is runtime proof.

- **Q1 - panel and navigation.** `OneTap.tsx` renders `<div className="Home">` inside the app-level
  `.Screen`, with `<h2>{label}</h2>` and, when `disposition !== null`, `<div>{label}: {activeJob?.state
  ?? 'Submitting'}</div>` plus the summary `<div>{summary.clips} clips, {summary.achieved_frames} of
  {summary.target_frames} frames</div>`. `label` is `'Regenerate'` or `'One Tap'`. Navigation is
  conditional on `disposition === 'applied'` **and** `refreshed.has(jobId)` **and** the job having been
  seen in flight during this mount (`watched.current === jobId`), then calls `setScreen('Studio')`.
  `REGENERATE_EXPLAINER` renders only when `disposition === null`, so it cannot be present during a
  generation - but the reads are scoped to the panel regardless.
- **Q2 - submit lock.** `jobStore.tsx` holds `const submitLock = useRef(false)` in the *provider*, not
  the screen, "so a submission and its dedup survive navigation". `submitGeneration` does
  `if (submitLock.current || ownerSession === null) return null; submitLock.current = true;`
  **synchronously, before any `await`**. So two synchronous `el.click()` calls in one tick do exercise
  the lock, and the dedup is the ref - not the DOM `disabled` state, which React has not re-rendered
  yet. React is `19.3.0`. This is why the button samples are context only and the proof is the
  revision step.
- **Q3 - banner text.** `components/ErrorBanner.tsx` renders `<div className="ErrorBanner"><span>{message}</span>`.
  `App.tsx` renders one **outside** `.Screen` as `` `${failure.code}: ${failure.message}` `` from an
  `ApiError`. Whether a backend message can contain an absolute media path was **not** established, so
  the harness does not assume it either way: all banner text is scrubbed of drive-qualified paths, UNC
  paths and long digests before it is recorded.
- **Q4 - `core.frame_rate`.** `aero-core` `FrameRate` is a serde **enum** whose variants are renamed to
  `"num/den"` strings (`"24000/1001"`, `"24/1"`, `"25/1"`, `"30000/1001"`, `"30/1"`, `"48/1"`,
  `"50/1"`, `"60000/1001"`, `"60/1"`, `"100/1"`, `"120000/1001"`, `"120/1"`, `"240/1"`). So
  `project.json` carries a **string**, and `[string]$j.core.frame_rate` is correct. That closed list is
  exactly the harness's `$supportedRates`, which `-ProjectRate` and `-GridRate` are validated against.
- **Q5 - `TopBar-status`.** `App.tsx` composes
  `` `${projectName ?? 'project'} . ${state.dirty ? 'unsaved changes' : 'saved'} . rev ${state.revision.revision} . undo:${...} redo:${...}` ``
  when a project is open, `'No project open'` when none is, and **`'Working...'` instead of the whole
  status while `busy`**. So `rev N` is *absent* during any busy window - which is a normal product
  state, not an error, and is exactly why a failed revision read must never be compared as proof (B3).
  `projectName` is the path's leaf only, so the status bar never carries a full owner path.

## Not yet proven

Unchanged in substance and restated so it cannot be missed: **no native run has been executed against
this head.** Everything above is static - parsed, hashed, diffed, and exercised by app-free
regressions. This branch carries **no B acceptance claim of any kind**, and `available_source_seconds`
stays instrumented-but-unexplained: the first instrumented native run is what answers it, and no
product behaviour is assumed or gated in the meantime.

## Response to the re-review of `62ab8a0` (NB1-NB5)

An independent re-review of `62ab8a0` returned **REQUEST CHANGES**. Its central finding was correct
and severe: that head **deleted `Cleanup` and `Get-Project-Facts` while nine call sites remained**, so
every native run would have aborted in G5 and left the launched app running, holding the exclusive
lease. The parse gate and all 51 app-free self-tests passed anyway, because PowerShell resolves
command names at *runtime* and `-SelfTest` exited before `Main-Flow`. That is a concrete
demonstration that parse gates are not runtime evidence, and the author's earlier "51/51" report must
not be read as such.

| # | Re-review blocker | Resolution |
|---|---|---|
| **NB1** | `Cleanup` and `Get-Project-Facts` called but never defined; no app cleanup at all; the doc described `Cleanup` behaviour that did not exist | Both restored. `Cleanup` is re-implemented to stop **only** the launched app and its re-scanned descendant tree, and only when an app was launched. A new **AST command-resolution gate** (`scripts/checks/command-resolution.ps1`) resolves every `CommandAst` name to a script-defined function or a command `Get-Command` can find, refuses to vouch for an implausibly small AST, and asserts the specific helpers whose loss motivated it. `-SelfTest` gained rows that call `Cleanup` with no app (asserting it throws nothing and stops nothing) and drive `Get-Project-Facts` against synthetic JSON in the real saved-project shape, so a removed helper fails loudly |
| **NB2** | Raw banner text still reached `run.log` and `cases[].detail` at four sites; the scrubber missed forward-slash, URL, encoded and spaced paths | `Banner-Describe` is now **categorical**: it emits `scope`, node `count` and a `class` (`none`, `model:no-project`, `model:zero-media`, `unrecognized`) and never the raw text; only an `unrecognized` banner adds a scrubbed 80-char preview. `Scrub-Private` was widened to forward-slash drive paths, paths **containing spaces**, `file://`/`asset://`/`http(s)`/`tauri://` URLs, UNC and `/mnt` forms, percent-encoded separators and 32+ hex digests. The C9 `Say` no longer writes raw banner JSON |
| **NB3** | The success-path revision read used an invented `[data-testid="TopBar-status"]` | `data-testid` **does not exist anywhere** in `apps/desktop/ui/src`; the real element is `<div className="TopBar-status">`. Fixed to `.TopBar-status`, matching every other revision read. Where the success path still cannot read a valid revision the harness now reports `rev_unreadable` and **BLOCKs**, instead of mislabelling a possibly successful run as `stalled`/`timeout` |
| **NB4** | A supplied `-ExePath` was pinned only optionally yet the run was marked attributable; the attested blob id was format-checked but never compared with the executed bytes; no timestamp or porcelain digest | `-ExpectExeSha256` is now **mandatory whenever `-ExePath` is supplied**, and `attributable` is cleared before that refusal. The harness computes the **git blob id of the bytes it is actually executing** (`sha1("blob <len>\0" + bytes)`, in-process because `git.exe` cannot resolve a WSL worktree) and requires it to equal the attested id, so an attestation from an older manifest no longer passes. `generated_at` and `porcelain_digest` are required and recorded |
| **NB5** | A scanner crash exited 1, indistinguishable from "findings"; the gate accepted any non-zero exit | The scanner now wraps `main` and returns **2** for any unexpected exception. The gate additionally fails on a `Traceback` in the scan output, and `scanner-selftest.py` already asserts the exact reported line set and exact exit codes 1/0/2 |

Non-blocking items also fixed: **N1** the G4 row compared flicks against a frame count, so it FAILed
exactly when the product was correct - it now converts to one unit and refuses to compare an invalid
read; **N2** the owned-tree walk filters on `CreationDate >= app launch time`, so a recycled PID's
children cannot be adopted, and a process whose creation time cannot be read is never stopped;
**N3** the misleading "no cmd.exe invocation remains" self-test row was corrected - and the residual
it disclosed (unbounded cargo/pnpm/ffmpeg waits, and PS 5.1 `-ArgumentList` quoting for a spaced
`.cmd` shim path) is now **closed** by removing the build route and bounding ffmpeg, as described
above; **N4** `-SourcePath` entries are validated **before** the run root is created, so a
refused source leaves no directory behind; **N5** the gates use `mktemp -d`, so concurrent runs cannot
overwrite each other's evidence; **N6** `groups_covered` was renamed `groups_with_any_pass`, because
G2/G3 earn PASS rows before One Tap runs and a fully BLOCKed G3 still listed as covered; **N7** the
stale paragraph above was corrected.

### Known open defect in the scanner (disclosed, not gated away)

`ps-argmode-scan.py` has a **false positive**, and its scope is **broader than this
document first claimed**. The real shape is: *a `[Type]::Member(...)` operand
followed by `+`, in any expression context*. An independent review found all of
these mis-flagged, including the fully parenthesised form this document recommends
as correct:

```powershell
$x = 'a' + [Guid]::NewGuid().ToString('N') + 'b'   # originally disclosed
$x = [Guid]::NewGuid().ToString('N') + 'b'         # also mis-flagged
$x = 'a' + [Math]::Max(1, 2) + 'b'                 # also mis-flagged
Say ('a' + [Guid]::NewGuid().ToString('N') + 'b')  # also mis-flagged, though fully parenthesised
$y.ToString('N')                                   # NOT flagged - a variable receiver is fine
```

The affected harness call sites were rewritten into two statements to avoid the
shape. The defect is **not fixed and not suppressed**; it is **tracked by the
self-test**. Those lines live in `scripts/checks/selftest-argmode.ps1` marked
`# KNOWN-FP`, and `scanner-selftest.py` asserts each one **is** reported, so the
defect cannot silently widen, change or be "fixed" without the suite noticing. A
false positive is safe-side for this gate - it can only cost a rewrite, never hide a
real bug - but the mode machine is not fully correct and this remains an open item.


## Prebuilt-only route: what is and is not proven

The build route was **removed**, so a native run needs a prebuilt `aerodirector.exe`
whose source and UI-embed provenance was **recorded at build time**.

A binary does exist in the predecessor task's `target-windows` (17,593,856 bytes,
sha256 `1058a844…`, built 03:16:52 from a `dist` produced at 03:14:23, with
`install/ui_build/cargo` exits all 0). Read-only checks found: both vite asset
**names** (`index-ixy5wSHU.js`, `index-B_X9sbxx.css`) appear as raw bytes inside the
exe; no product file under `apps/` or `crates/` was modified after the build; and
that worktree's product source is identical to base `f9599f1`. Since vite asset names
embed a **content hash**, and the build log's size (277.53 kB) matches the on-disk
file (277,531 bytes), that is a consistent chain.

**It is still UNPROVEN, and must not be cited as proven.** No git head, tree,
porcelain state or timestamp is recorded anywhere in that build's evidence - the
chain above is mtime and tree archaeology performed *after the fact*, while the
harness working tree held uncommitted edits. The raw JS *content* was not found in
the exe (assets are embedded compressed), so the embed relation is corroborated, not
extracted. And the run that used it recorded no `exe_sha256`, so even "that run
launched this file" rests on mtime ordering alone. **The legacy `MANIFEST.txt` is not
accepted as attribution** and its tip mismatch remains unaccepted.

**Therefore: a fresh owned build with recorded provenance is required.** The minimal
sequence, run outside this harness (which now refuses to build), every step bounded
and recorded:

1. Freeze the source at the approved head; record `HEAD`, `HEAD^{tree}`, an empty
   `git status --porcelain` and a sha256 digest of that output.
2. `pnpm install --frozen-lockfile`, then `pnpm build` (`tsc --noEmit && vite
   build`); record both exit codes, the vite-emitted asset names and sizes, and a
   per-file `dist/` manifest of `{path, bytes, sha256}`.
3. `cargo build -p aerodirector --features tauri/custom-protocol --locked` with an
   owned `CARGO_TARGET_DIR`; record the exit code, the `Finished` line, and the exe's
   `{bytes, sha256, mtime}`.
4. Corroborate the embed relation: assert every asset filename in the step-2 manifest
   appears as raw bytes in the exe, and that on-disk `dist` sizes equal the sizes the
   vite log printed. Record this as **corroboration**, labelled
   `dist_on_disk_not_proven_embedded`.
5. Write one build-provenance JSON binding all of it: head, tree, porcelain state and
   digest, `generated_at`, the dist manifest, the exe hash/size/mtime, tool versions
   (node, pnpm, rustc, cargo, ffmpeg) and the exact command lines.
6. Only then is `-ExpectExeSha256` meaningful.

Honest limit: a `dev`-profile cargo build is **not bit-reproducible** across machines
or toolchains. "Deterministic" here means *fully recorded and attributable*, not
byte-identical on rebuild.

`ui_build_manifest` in the run ledger hashes whatever `dist` holds on disk at
provenance time. Under the prebuilt-only route that is **unrelated residue** and must
never be cited as attribution for the run; it is labelled accordingly.
