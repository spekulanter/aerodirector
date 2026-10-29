# AeroDirector — handoff for the next coding model

Snapshot date: 2026-10-29. Refresh GitHub state before acting; the PR snapshot below is point-in-time guidance, not live status.

## Product goals

Work toward an integrated, usable video editor rather than maximizing the number of small PRs. The product priorities are:

1. **One Tap:** create an attractive, modern edit with little manual setup. Keep generated results editable in Studio. Provide polished presets for pacing, visual treatment, transitions, title cards, and soundtrack while preserving user control.
2. **Effects and transitions:** deliver a small polished starter set, with consistent behavior in preview and final export. Add more templates after the end-to-end path is dependable.
3. **AI-assisted editing:** plan optional Claude and OpenAI support for One Tap suggestions/planning. Keep deterministic behavior as a fallback. Consider MCP for external integrations where it fits; avoid coupling core editing to a network provider.
4. **Integration and stability:** verify complete user flows after the relevant PRs land. Use focused checks during feature work; broad regression testing can follow once the core experience is integrated.

## Repository starting point

At the audit snapshot, GitHub `main` was `c867ccdbef93b6a0a5d3e288917cbe8ee5845e64`. The local development clone had a different shallow history and local `main` at `c34025f`; do not use that local `main` as the starting point. Start from a fresh clone of current GitHub `main` after the owner has reviewed/merged the desired PRs.

The two local-ahead commits correspond to still-open PRs, not changes merged to GitHub main:

- PR #442: media relink backend workflow.
- PR #444: missing-media detection/relink UI, stacked on #442.

Do not push local `main` or force-push. Use the PR branches and review/merge order.

## PR backlog and merge approach

The audit snapshot listed 320 open PRs. Many are stacked. GitHub marked the newest 30 mergeable, but reported no check runs or submitted reviews for them at that time. `mergeable` only means no detected conflict against the current base; it is not CI or review approval.

Do not try to merge all open PRs. First choose a focused release scope, inspect current diffs and checks, and close/defer stale or duplicate work. Merge each dependency chain from parent to child, refreshing the child's base/diff after the parent lands. Relevant chains at the snapshot:

- Relink: #442 → #444 → #449 → #452 → #456.
- One Tap templates/titles: #448 → #450 → #455 → #457 → #466 → #469 → #471.
- One Tap soundtrack: #339 → #366 → #367 → #445 → #467 → #473 → #485.
- Export resolution: #468 → #472 → #482; export quality: #477 → #479.
- Transition presets: #418 → #421 → #447 → #451.
- Looks: #424 → #426 → #433 → #439.
- Quick Adjust transitions: #420 → #434 → #441 → #443.
- SRT subtitles: #460 → #462 and #484.
- Audio import: #461 → #465.
- Project stats: #381 → #388.

Some branches may have been merged, closed, or updated since the snapshot. Query GitHub before using this as a queue. Pay particular attention to the One Tap template base branch used by #448 and refresh dependencies before deciding its status.

## Project references

Read these from the fresh clone before implementation:

- `README.md` and `AGENTS.md` for setup and repository conventions.
- `docs/ROADMAP.md` for planned product direction.
- Current source and current GitHub PRs for actual implementation status; older `.polly` state/registry files may be stale.

## Working style

- Build one coherent feature at a time in an isolated branch/worktree.
- Keep PRs scoped to the feature and state dependencies explicitly.
- Run focused checks relevant to each change, and report exact commands/results. Do not describe a PR as tested if the runner was unavailable.
- Ensure visible UI is connected through the real API/backend/render path; helper-only or visual-only changes are not complete user features.
- Get an independent review for critical changes; fix blockers in the same PR and review the updated head.
- The repository owner reviews and merges PRs. Do not merge on the owner's behalf.
- Never put tokens, credentials, or private media in the repository or handoff.

## Local preservation note

The prior local clone contained shallow-history metadata, local-only stash commits, work-in-progress in 84 dirty worktrees, and many linked worktree checkouts. None of that uncommitted local work is in this PR or on GitHub.

The owner has a **separate external preservation archive** (verified Git bundle with all local branches and stash commits, plus per-worktree diffs and untracked files). That archive lives outside the development tree and must be transferred independently to any new machine or model.

### Do not delete the old local environment until:

1. The external preservation archive has been copied to the new machine.
2. The Git bundle in the archive passes `git bundle verify` on the new machine.
3. The owner has reviewed the dirty-worktree diffs for any unique work worth keeping.
4. Stash patches have been inspected and applied where needed.

### Restoring from the preservation archive

1. Clone fresh from GitHub: `git clone https://github.com/spekulanter/aerodirector.git`
2. Verify the bundle: `git bundle verify <path-to-bundle>`
3. Fetch all refs: `git fetch <bundle> 'refs/heads/*:refs/heads/*' 'refs/handoff/stashes/*:refs/handoff/stashes/*'`
4. Inspect stash patches before applying — one stash (PR #197 cross-review) has no corresponding GitHub PR and is the only known copy.
5. Review dirty-worktree diffs for unique uncommitted work before discarding.

Ask the owner for the archive location and transfer instructions. Do not attempt to reconstruct the local state from GitHub alone — the bundle preserves commit history, but uncommitted worktree changes exist only in the archive.
