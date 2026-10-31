# AeroDirector — handoff for next session

Updated: 2026-10-30

For a ready-to-paste Claude Code prompt, see
[`CLAUDE_CODE_START_PROMPT.md`](CLAUDE_CODE_START_PROMPT.md). The repository is
`/mnt/c/dev-aerodirector/aerodirector`; `/mnt/c/dev-aerodirector` is only its parent workspace.

## Current goal and working rules

As reiterated on 2026-10-30, consolidate useful, verified existing PR work into one local `main`
as quickly as practical, then develop only in that main checkout. Do not create new PRs for routine
changes. Review dependencies and fix defects while porting; do not blindly replay diffs. Preserve
all current worktree changes.

The user previously explicitly prohibited GitHub-side merges, closes, branch deletion, and recovery
archive edits without separate confirmation. The later request to consolidate PRs into `main` is
being treated as authorization for **local integration only**. Do not change GitHub PR state or push
unless the user explicitly confirms those remote actions. An open PR is not a merged PR.

Earlier user preference requested Qwen-only workers, at most three concurrently, replenished as they
finish. The managed worker launch returned “Session orchestration is disabled” in the latest
session, so work continued solo; no Claude subagents were used. The user is considering Claude Code
as the next direct development session in this same checkout, following the roadmap. Do not treat
old worker instructions as a reason to delay direct roadmap work.

## Checkout and integration point

- Workspace checkout: `/mnt/c/dev-aerodirector/aerodirector`
- Current branch: local `main`
- Current HEAD: `9b130809502f7cd347dda035a5243b3076865474` — `merge: integrate PR #451 — typed transition styles`
- Its first parent is `109f679d04b6dd77e1cc2eb6332315594f302999`; second parent is
  `d03a326fe1fb93c27ca0ffc3f9ec1170aba684aa`.
- The integration history includes local merges through PRs #418, #421, #447, and #451. This does
  not imply every open PR is incorporated or that any PR is merged on GitHub.
- `origin` is `https://github.com/spekulanter/aerodirector.git`. A public web open of the PR page
  returned 404; use authenticated GitHub tooling if available before reporting live PR status.

## Preserve this recovery archive

Keep `/mnt/c/dev-aerodirector/aerodirector-20261029/` as a recovery archive. It contains the
2026-10-29 README, preservation report, handoff, bundles, stashes, and PR diffs. Do not mass-restore
branches, worktrees, or stashes from it. Before recovering any specific work, compare the archive's
README and preservation report against current GitHub and the current checkout, then restore only
the concrete missing change required by the current goal. Do not delete or modify the archive.

Archive materials were read during handoff preparation. Its README and report are a historical
2026-10-29 snapshot, not current GitHub truth. They disagree on the number of captured dirty
worktrees (README inventory says 71; the later report/handoff says 84), so do not rely on a count
or bulk-restore from either. The complete bundle is named
`aerodirector-20261029-complete.bundle`; the README marks the older
`aerodirector-20261029.bundle` as superseded. The archive warns not to delete `/mnt/c/dev` until
the bundle is transferred/verified and unique dirty worktree and stash content is reviewed.

The repo's `AGENTS.md` points to `.polly/HANDOFF.md` for live state, but that file was absent in
this checkout during handoff preparation. Do not infer that its notes were checked.

The archive handoff contains a historical GitHub snapshot: `origin/main` at `c867ccd`, 320 open
PRs, no reported checks/reviews in its sample, and dependency hints such as #418 → #421 → #447 →
#451 (now integrated into this local branch), #442 → #444 → #449 → #452 → #456, #448 → #450 →
#455 → #457 → #466 → #469 → #471, and #339 → #366 → #367 → #445 → #467 → #473 → #485. These are
stale audit notes; refresh each live PR base/head, status and dependencies before using them.

## Current checkout and working tree

- Checkout: `/mnt/c/dev-aerodirector/aerodirector`; branch `main`; HEAD
  `9b130809502f7cd347dda035a5243b3076865474` (`merge: integrate PR #451 — typed transition styles`).
- Current status after adapting #474, #476, #468/#472, and #483, and adding this handoff plus the
  Claude start prompt: 37 tracked files modified and 10 untracked files. These include earlier
  deliberate local changes; preserve them and do not reset,
  clean, stash, or discard them.
- Untracked `docs/NEXT_MODEL_HANDOFF.md` is this working memory. Keep it untracked unless asked to
  add it to source control.

### Roadmap progress snapshot (estimates, not acceptance results)

These are rough implementation estimates from the code and evidence inspected on 2026-10-30. They
are not test pass rates or formal milestone sign-offs. A0's real-footage exit gate has not been
shown as passed, so A0 must not be reported complete. The Day-1 document records Mini 3 4K30 and
FFmpeg/encoder paths as GO, but lacks real 2.7K60 and 1080p60 owner samples.

| Milestone | Approx. implementation | Evidence / remaining gate |
|---|---:|---|
| A0 Personal Alpha | 85–90%; exit gate unconfirmed | Day-1 baseline is documented; verify all eight real-footage exit criteria, especially save/reopen, 1080p/4K30, and real 60fps clips. |
| B One Tap + Quick Adjust | 60–70% | Planner, One Tap, protections, pins and regeneration exist; native B harness explicitly covers groups 1–5 only, with G6–G10 outside its scope. |
| D local MCP | 0% | No `crates/aero-mcp` exists in this checkout. |
| A1 Studio foundation | 15–25% | Partial local Studio/export improvements; drag editing, relink/backup and full profile validation remain unconfirmed. |
| C in-app AI Director | 0% | No implementation evidenced. |
| R release preparation | 0% | Dev runtime exists; redistributable runtime, license audit and installer are future work. |
| E later features | intentionally deferred | Not part of the near-term completion target. |

Do not calculate one overall project percentage from these unlike milestones. The current decision
point is to verify A0's exit gate, then continue B and D in roadmap order. The full roadmap remains
the source of scope and acceptance criteria.

Current local work includes:

- Home recents empty-search controls; One Tap style/duration shortcuts.
- MediaBin Escape-to-clear selection (`MediaBin.tsx`, `Studio.tsx`, key model and tests), adapted
  from open PR #423 while preserving current Home/End keyboard navigation.
- MediaBin name/duration sorting adapted from PR #483. Its duration comparator uses exact `SrcTime`
  rationals (the PR compared only frame counts, which is wrong for mixed frame rates); filename
  sorting uses numeric collation and the controls expose sort state to screen readers.
- Source Monitor and Timeline go-to-frame/timecode with shared parser, validation and tests.
- Timeline snap toggle, sub-frame split/move safeguards, zoom-to-selected-clip, and fit-zoom
  clamping. The #330 port uses the current flick-to-pixel scale and actual rendered bounds for
  centering; the upstream raw `duration / 10_000_000` conversion and unbounded zoom were not used.
- Preview double-click play/pause feedback, timer cleanup, centering over the video, and
  `user-select: none`. Its animation keyframe is in imported `apps/desktop/ui/style.css`; upstream
  PR #422 targeted an unused `src/style.css`.
- Per-clip mute display and renderer plumbing from `Clip.muted` to `RenderSegment`/FFmpeg
  `volume=0`, including a muted regression test. The core/API mute path is already present in local
  history.
- Import queue adaptation from PR #476: Choose Files and drag/drop add unique paths to an in-memory
  queue; users can remove entries before starting import with the mouse or Delete/Backspace on a
  focused queue row. Duplicate starts are guarded; focus returns to the adjacent row (or Choose
  Files). Terminal jobs allow queuing another batch while retaining the old completion summary;
  the old job is replaced only after the new import starts successfully or the user chooses Import
  More. Existing retry, completion, and reveal behavior remains. Queue removal never changes source
  media.

These changes correspond in part to PRs #331, #333, #334, #335, #375, #330, #422, #423, and #476, but
those GitHub PRs remain open unless live GitHub says otherwise. The PR #435 audit recommends
skipping it as written: on magnetic V1 tracks, `MoveClip` removes then reinserts at a boundary, so
a one-frame nudge target is rejected. PR #476 is being adapted, not copied: preserve
`chooseFilesDisabled` terminal-state semantics and current Import feedback. PR #475 audit confirms
color labels are worthwhile, but its branch stacks #442 media-relink backend and #444 relink UI;
port only the #475 color-label commit. The branch also parents #480 and #487, which need their own
audits.

The snap behavior is intentionally constrained to avoid backend frame-alignment errors: with snap
off, mouse seeking and comma/period playhead steps can land at half-frame increments; keyboard
trim and drag trim remain frame-aligned; split (S and toolbar) and move (M) reject a sub-frame
playhead. Reorder/delete/ripple-delete retain frame-aligned clip boundaries. Snap defaults to on
and currently is component state, not persisted.

Authenticated GitHub connector reads on 2026-10-30 confirm remote `main` is still
`c867ccdbef93b6a0a5d3e288917cbe8ee5845e64`. A date-partitioned scan returned 321 unique open PRs
from #33 through #488. The local `gh` CLI token is invalid, but the authenticated connector
successfully fetched the current list and selected PR metadata. PR #472 depends on #468 (its base
is the #468 branch). Treat each PR as open until GitHub reports it merged; local adaptation does
not change its GitHub state. PRs #328 → #330 → #333 → #335 form an open dependency chain;
the local timeline already has reset zoom, while #330 required a corrected implementation.

Further Qwen audits: #474 is ADAPT. Planner fade math/defaults look sound, but the PR misses the
`nativeApi.oneTap` wrapper argument and does not reset fade in `resetToDefaults`. Also preserve the
existing `submitGeneration(..., scope)` call from QuickAdjust: inserting fade before `scope` would
break its positional argument/type. PR #453 is ADAPT; retry needs the failed job context/settings
passed through to ExportDialog, and its test additions must coexist with local export race tests.
PR #478 should be skipped: #451 already supplies typed transition kinds and safe renderer mapping;
#478 reintroduces string-based transition handling with compile, validation, and asynchronous
post-generation edit defects. The user-facing preset idea would need a new design wired into the
planner rather than a port of that diff.
PR #477 is ADAPT: against #472 it misses new `RenderSettings` arms in `bitrate()` and duplicates
`PRESET_KEY`/imports with #468; replace its floating-point bitrate multiplier with integer math
and add a bitrate regression test. No code from #477 has been ported yet.
PR #483's sorting commit is adapted locally; its branch also contains #442/#444 media-relink
commits, which were not ported. Independent diff review found an issue missed by the Qwen audit:
sorting by `frame_count` is incorrect for mixed source frame rates. The local implementation
compares exact `SrcTime` rational durations instead. PR #416's audit was cancelled before a result
was returned.

Full-scan triage on 2026-10-30, aligned to `docs/ROADMAP.md` and `docs/PLAN.md`: the roadmap labels
A0 Personal Alpha as active, followed by B (One Tap + Quick Adjust), D (MCP), A1, C, then release
and later features. Do not treat zero open PRs as a milestone. Scan the 321 titles/refs to find
possible work, then inspect a PR's code only when it addresses a current milestone gap.

The Day-1 checks establish that Mini 3 4K30 media and the local FFmpeg/encoder path can work, but the
60 fps sample-profile check is still marked NO-GO pending owner footage. The roadmap's complete A0
real-footage exit test is not shown as passed in this checkout, and the live `.polly/HANDOFF.md`
referenced by ROADMAP is absent. Therefore first establish the actual A0 exit-test status from the
owner's real files / Windows app; do not infer A0 completion from unit tests or PR state. If A0 is
green, continue the already-started B milestone rather than doing unrelated A1/E work first.

PRs by roadmap fit:

- Already adapted locally: #474 (One Tap audio fade), #476 (pending import queue removal), #483
  (MediaBin sorting), and #468 → #472 (export resolution). #468/#472 are an A1-style export-control
  improvement, not a prerequisite for B; their local changes are uncommitted and should be preserved
  but must not delay the next active-milestone task.
- B music candidate, only if music is chosen as the next B slice: #461 (audio import) → #445
  (append-to-timeline base) → #467 (audio append; explicitly depends on #461 and #445) → #473
  (One Tap soundtrack picker) → #485 (optional mix control). This is a multi-PR feature chain, not
  five independent required merges. Review the diffs and decide whether they are faster/safer to
  adapt than implementing the scoped B behavior directly.
- A1 candidates for later: #442 → #444 (missing-media relink), #453 (retry from export history;
  retain the failed job's settings/context), and the already-adapted #468 → #472 pair.
- Defer #460 title cards and dependent #484 subtitles: titles are explicitly in roadmap E (later).
  Defer #475 color labels and standalone calculator windows as non-milestone polish. #487's
  0.25–8× speed range is broader than A1's stated ~0.5–2× and has no UI controls, so do not port
  without redesign. Skip #435 as written (magnetic one-frame nudge target rejected); skip #478 as
  written because local #451 already supplies typed transition kinds and #478 has known defects.

The 321-PR scan was metadata triage, not a code audit of all 321 diffs. Use GitHub PRs as optional
source material; do not spend hundreds of hours clearing the PR queue or change PR state remotely.

PR #474's One Tap bookend fade has now been adapted locally in the planner, desktop command,
generated-style binding, native API wrapper, job store, and One Tap UI. The existing positional
`scope` parameter stays in place for QuickAdjust; fade is appended after it and is only selected
for initial One Tap generation. Regeneration keeps the current normal-fade default. Resetting
One Tap preferences resets fade to Normal. The planner test covers Short, Long (including the
half-clip cap), and None.

PRs #468 and #472 are now adapted locally as one dependent export-resolution feature. The UI offers
Source, 720p, 1080p, 4K, 1080p Vertical, and 4K Vertical. The backend maps each fixed preset to
explicit output dimensions, checks the 30/29.97 fps requirement for both 4K choices, and keeps the
existing aspect-ratio-preserving scale/pad render path. `Source` uses a new `ExportSource` variant
that keeps project dimensions; #472 as written incorrectly assumed `Export1080p` used project
dimensions, while the current desktop code hard-codes 1920×1080 for that variant. Existing saved
1080p/4K preferences migrate to their matching new choices, and the default remains 1080p to avoid
changing established export behavior. Vertical output is described as padded when needed, not
stretched.

Verification performed:

- Passed `cargo test -p aero-render --lib` (14 tests),
  `cargo clippy -p aero-render -- -D warnings`, `cargo fmt -p aero-render --check`, and
  `git diff --check`.
- Passed direct Node checks for `timelineZoomModel.test.ts`, `gotoFrameParser`,
  `previewFeedback.test.ts`, `mediaBinKeys.test.ts`, `importQueue.test.ts`, and
  `mediaBinSort.test.ts`.
- Passed `cargo test -p aero-planner` (48 integration tests), `cargo fmt -p aero-planner --check`,
  and `git diff --check`; direct Node checks passed for `oneTapModel.test.ts`, `importQueue.test.ts`,
  `mediaBinSort.test.ts`, `mediaBinKeys.test.ts`, `previewFeedback.test.ts`, and
  `timelineZoomModel.test.ts` after the #474 adaptation.
- Passed `cargo test -p aero-render --lib` (15 tests, including new bitrate coverage), direct Node
  checks for `exportModel.test.ts` and `exportPreferences.test.ts`, `cargo fmt -p aero-render
  --check`, Rust formatting checks for `apps/desktop/src/jobs.rs` and `jobs_tests.rs`, and
  `git diff --check` after the #468/#472 adaptation. The desktop dimension integration cases were
  added to `jobs_tests.rs` but could not be executed because the desktop build stops at missing
  `dbus-1` before compiling the package.
- `cargo check -p aerodirector` is blocked because this WSL environment lacks the system
  `dbus-1` development package (`dbus-1.pc`); the build stopped in `libdbus-sys` before checking
  the desktop crate.
- Current `gotoFrameParser.test.ts` cannot run directly because it imports `vitest`, which is not
  installed in this WSL checkout; a prior parser smoke check passed. The UI typecheck/lint remains
  unavailable because dependencies are absent and registry DNS previously failed.
- Full `cargo test -p aero-render` did not pass in WSL: six `attempts` tests passed, nine audio
  integration tests failed because `ffmpeg` is absent; `ffmpeg_exact` was not reached.
- UI typecheck/lint could not run because dependencies are absent and npm registry DNS failed.
- `cargo fmt --all --check` reports formatting in unchanged `apps/desktop/src/main.rs`; renderer
  scoped formatting passes.

## Repository instructions to read

Read `AGENTS.md` first; it directs agents to `docs/ROADMAP.md`, `docs/PLAN.md`,
`docs/A0_DAY1_CHECKS.md`, and `docs/DJI_MEDIA.md`. `CLAUDE.md` says to follow `AGENTS.md`.
Key boundaries: `aero-api` is the only project-state mutator; preserve integer flicks and exact
rational source time; never alter source media; renderer files are generated output. Prefer a small
user-visible slice in the shared checkout. The user's explicit preference is direct development
without opening new PRs.

## Next actions for direct development in Claude Code

1. Open the existing checkout `/mnt/c/dev-aerodirector/aerodirector` directly on local `main`.
   Read `AGENTS.md`, `docs/ROADMAP.md`, `docs/PLAN.md`, `docs/A0_DAY1_CHECKS.md`, and
   `docs/DJI_MEDIA.md`. Check branch, HEAD, full status, and tracked/untracked diffs before editing.
2. Preserve all current edits. Do not reset, clean, stash, mass-restore the archive, or treat a
   GitHub PR as merged. The last inventory found 37 tracked modifications and 10 untracked files;
   refresh before acting. The unexplained reflog reset entries remain historical; do not repeat
   destructive commands.
3. Use the roadmap as the work plan, not the PR queue. ROADMAP marks A0 active; the `.polly/HANDOFF.md`
   it points to is absent. Day-1 marks Mini 3 4K30/FFmpeg GO but 60 fps sample coverage NO-GO pending
   owner footage. Establish the real-footage A0 exit-test status. If A0 is complete, resume B; if it
   is not, address only the concrete A0 blocker.
4. Treat PRs as optional source material. Do not process hundreds of PRs. The possible B music chain
   is #461 → #445 → #467 → #473 → #485, with #485 optional; inspect it only if music is selected as
   the next B slice and compare its total cost with a direct implementation. #468/#472 are already
   locally adapted but are A1-style export controls and must not block B. #442/#444 are A1 relink
   candidates. Titles (#460/#484), color labels (#475), and utility windows are later or optional.
5. Develop directly in local `main`, with no new PR for routine work. Do not push, merge/close GitHub
   PRs, delete branches, or edit `/mnt/c/dev-aerodirector/aerodirector-20261029/`. Make coherent local
   recovery commits after review and available checks. Report precisely what was and was not verified.
