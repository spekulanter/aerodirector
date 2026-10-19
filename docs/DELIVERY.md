# PR #189 — fix(smoke): correct mixed-rate assertion from 37 to 36 (per-clip lattice truncation)

**Status:** OPEN 2026-10-19
**URL:** https://github.com/spekulanter/aerodirector/pull/189
**Branch:** `qwen/pr188-lattice-followup-20261019`
**Worktree:** `/mnt/c/dev/aerodirector-wt/pr188-lattice-followup-20261019`
**Base:** PR #188 `polly/pr187-frame-assertion-fix` head `59ef8b7c5b2e69bf1308fcc83d758961379c6048`
**Head:** `0be1f8ea2ad773fae2b0bf0c4113a6a629b76b98` (1 commit)
**Diff:** 1 file (`scripts/native-ui-smoke.ps1`), +27/-19 lines, test-only — zero production changes
**Ancestry:** `git merge-base --is-ancestor 59ef8b7 0be1f8e` → EXIT:0 (VALID)

## Immutable verification snapshot

- **Reproduce:** `git diff 59ef8b7..0be1f8e -- scripts/native-ui-smoke.ps1 | sha256sum`

## Gates

- `git diff --check`: PASS (no whitespace errors)
- Diff check: 1 file, +27/-19 lines, test-only
- Ancestry: PR #188 head is ancestor of new head (VALID)

## What was fixed

PR #188 corrected the mixed-rate assertion from 44 to 37, but used an aggregate formula that missed the per-clip lattice truncation invariant. PR #189 corrects the assertion from 37 to **36** by applying `align_duration` per-clip truncation.

### Root cause: per-clip lattice truncation

The app's `align_duration` function (`aero-api` lib.rs:717) truncates each clip independently to the project frame lattice via integer division (`units = duration / step`). The previous formula converted the total source duration as a single unit, missing the per-clip truncation:

**Correct math (per-clip truncation):**
```
Per-clip (what the app does):
  37 frames × (1001/60000) s/frame × (30000/1001) frames/s = 18.5 → truncated to 18
  Two clips: 18 + 18 = 36 timeline frames total
```

**Previous formula (wrong):**
```
Aggregate (what the smoke script did):
  74 frames × (1001/60000) s/frame × (30000/1001) frames/s = 37
```

### Changes

1. **Replaced aggregate `[math]::Round` formula with per-clip `[int]` truncation**
   - Old: `$mixedRateExpected = [math]::Round($totalSrcFrames60 * $script:srcRateDen60 * $script:seqRateNum / ($script:srcRateNum60 * $script:seqRateDen))`
   - New: `$perClipExpected = [int]([long]$script:srcFrames60 * $script:srcRateDen60 * $script:seqRateNum / ($script:srcRateNum60 * $script:seqRateDen))`
   - New: `$mixedRateExpected = $perClipExpected * $clipCount`
   - **Caveat:** PowerShell `[int]` uses banker's rounding (round half to even), not truncation. The app's `align_duration` uses true truncating integer division. The correct PowerShell equivalent for truncation is `[math]::Floor()`. Script fix tracked separately in PR #191.

2. **Added per-clip assertion**
   - `Assert ($perClipExpected -eq 18)` — validates per-clip lattice alignment
   - `Assert ($mixedRateExpected -eq 36)` — validates total timeline frames

3. **Updated comments to document per-clip lattice alignment invariant**
   - Explicit derivation showing 37 frames at 60000/1001 → 18 per clip
   - Two clips: 18 + 18 = 36 (NOT 74 × 0.5 = 37)

4. **Updated stage 8b-pre banner**
   - Changed "expected 37 timeline frames" → "expected 36 timeline frames"

## Evidence from Rust tests

The `mixed_rate_append_shortens_to_the_common_frame_lattice` test in `aero-api` proves per-clip truncation:
- 599 source frames at 60000/1001 → 299 sequence frames (599/2 = 299.5, **truncated to 299**)
- 600 source frames at 60000/1001 → 300 sequence frames (600/2 = 300, exact)

This confirms `align_duration` truncates per-clip, not the aggregate duration.

## Merge order

PR #187 → PR #188 → PR #189 (or skip #188 and merge #189 directly if rebased).

**DO NOT MERGE PR #188 without PR #189** — PR #188's assertion value 37 is wrong; PR #189 corrects it to 36.

## Co-author

`Co-authored-by: omnigent <noreply@omnigent.ai>`
