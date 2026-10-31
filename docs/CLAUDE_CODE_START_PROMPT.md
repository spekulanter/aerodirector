# Claude Code start prompt — AeroDirector

Copy the prompt below into Claude Code after opening the repository folder:

```text
Continue AeroDirector development directly in the existing local repository. The repository root is:
/mnt/c/dev-aerodirector/aerodirector

Do not open or create a PR for routine work. The goal is to keep developing together on the local main branch, guided by the product roadmap. Existing GitHub PRs are optional source material: use only useful, verified changes that close a current roadmap gap. An open PR is not merged. Do not merge or close anything on GitHub, push, delete branches, or edit the recovery archive without my separate explicit confirmation.

Preserve the recovery archive at /mnt/c/dev-aerodirector/aerodirector-20261029/ exactly as it is. Do not mass-restore its branches, worktrees, or stashes. If you identify a specific missing change there, compare it with current GitHub and this checkout first, then recover only that concrete change.

Before editing, from /mnt/c/dev-aerodirector/aerodirector:
1. Read AGENTS.md, docs/ROADMAP.md, docs/PLAN.md, docs/A0_DAY1_CHECKS.md, docs/DJI_MEDIA.md, and docs/NEXT_MODEL_HANDOFF.md.
2. Check the branch, HEAD, full git status, and all tracked and untracked diffs. Preserve every existing modification; do not reset, clean, stash, or overwrite them. The known baseline is local branch main at 9b130809502f7cd347dda035a5243b3076865474 with 37 modified tracked files and 10 untracked files as of 2026-10-30 (including the handoff and this prompt); refresh before acting because this may have changed.
3. Confirm the current authenticated GitHub main and relevant open PR/dependency status if authenticated access is available. Do not present old PR metadata as current. If access is unavailable, state that limitation and continue from local evidence.
4. Use docs/ROADMAP.md as the product plan. It orders work A0 → B → D → A1 → C → R/E. The old Phase 0 plan is superseded. docs/PLAN.md defines architecture boundaries, not milestone order.

Decision and next work:
- A0 is the active roadmap milestone. Day-1 checks document real Mini 3 4K30 footage and FFmpeg/encoder GO, but real 2.7K60 and 1080p60 samples are missing. The full A0 exit test has not been proven complete in the handoff. Establish its actual status from available evidence. Do not claim A0 complete based on unit tests or PR state. If an A0 criterion is blocked only by unavailable owner footage, clearly identify that and proceed with independent work.
- Once A0 is verified, continue B, then D. Do not spend time clearing the entire PR queue or doing unrelated E polish.
- PR triage snapshot from 2026-10-30: 321 open PRs were enumerated by title/metadata, not all code-audited. Locally adapted work includes #474 One Tap fade, #476 import queue, #483 MediaBin sorting, and #468 → #472 export resolutions. These are local uncommitted changes, not GitHub merges. #468/#472 are useful but A1-style and must not delay B.
- Possible B music dependency chain, only if music is selected as the next slice: #461 audio import → #445 append-to-timeline base → #467 audio append → #473 One Tap soundtrack → #485 optional mix control. Recheck live dependencies and inspect the whole chain before porting; direct implementation may be faster.
- Later A1 candidates: #442 → #444 media relink and #453 retry from export history (must retain failed job context/settings). Defer #460/#484 titles/subtitles as E; #475 color labels and utility windows as optional polish. Skip #435 as written (magnetic one-frame nudge target rejected) and #478 as written (local #451 already has typed transitions; PR has defects). Do not port #487's 0.25–8× range as-is; roadmap calls for about 0.5–2× and the PR lacks UI controls.
- These PR notes are dated. Verify before acting. Never infer GitHub merge status from local adaptations.

Relevant implementation constraints: aero-api is the only project-state mutator; preserve integer flicks and exact rational source time; do not alter original media; keep renderer output generated; use the canonical RenderGraph. Prefer the smallest coherent user-visible task that advances the active milestone.

Verification honesty: run only checks relevant to the change and report exact commands/results. Known environment limitations from the handoff: cargo check -p aerodirector is blocked in this WSL setup by missing system dbus-1 development files; UI typecheck/lint could not run because node dependencies are absent and registry DNS failed; full aero-render integration tests need ffmpeg, which is absent in WSL. Do not claim these passed. Record what was tested and what was not.

At the start, summarize the current branch/HEAD/status and any difference from this handoff. Then state the single next milestone task you recommend, why it is the best next step, and proceed while preserving all work. Work in this shared local main checkout; do not create a new branch or PR unless I later ask.
```
