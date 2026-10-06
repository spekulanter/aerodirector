# SP-02 FFmpeg source-recipe evidence

Status: evidence record for SP-02 preparation. It is not a passed SP-02, not a
source-correspondence proof and not a shipping approval. **Shipping remains
NO-GO.** It does not change the accepted [packaging ADR](../adr/0010-ffmpeg-artifact.md).

Scope: how the pinned BtbN recipe selects the FFmpeg source, and what is and is
not known about the source actually compiled into one candidate archive. Read-only
observations; no source, binary, build log or native execution was downloaded or run
for this document. No upstream file content is reproduced here.

## Candidate

| Item | Value |
|---|---|
| Recipe repo / commit | `BtbN/FFmpeg-Builds` @ `9acad4a9ef1583096af7836cc1e9c8cbcb4d3950` |
| Workflow run / build job | `37308523891` (https://github.com/BtbN/FFmpeg-Builds/actions/runs/37308523891) / job `111764257700`, variant win64 lgpl-shared 9.0 |
| Artifact | id `11345899870`, artifact-zip SHA-256 `e57853eb32052237b2c8fcad16a6b9ec969a42f5abee7e306aa967eb657675ce`, expires 2026-10-19T12:17:37Z |
| Release ZIP | `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip`, SHA-256 `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` |
| Candidate FFmpeg commit (inferred, see below) | `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` |

## Primary records fetched for this question

Seven records (one a failure), all on 2026-10-06. `R` = recipe commit above;
raw form is `https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/R/<path>`.

| # | Public URL | Result | Accessed (UTC) | SHA-256 of saved response |
|---|---|---|---|---|
| r1 | `.../R/scripts.d/99-ffmpeg.sh` (guessed path) | 404, failure | 21:51:22Z | `d5558cd419c8d46bdc958064cb97f963d1ea793866414c025906ec15033512ed` (404 body) |
| r2 | https://api.github.com/repos/BtbN/FFmpeg-Builds/git/trees/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950?recursive=1 | 200, 311 entries, `truncated=false` | 21:51:27Z-21:51:29Z | `94d51ec048b5f5cafbff32f498819ece9d67939941c8dd5a8de1b2c2082e35db` |
| r3 | `.../R/build.sh` (blob `a97e55c906115a189fe54b568ee949fc1b21cb68`) | 200 | 21:51:44Z-21:51:45Z | `76d3d01f72aba007d91b91be3d99acfbf23e0cadaa8d18e6bd2d9b306ab74a4d` |
| r4 | `.../R/addins/9.0.sh` (blob `3dda2579adfdb982d2990eca5dab7548c4a4158e`) | 200 | 21:51:45Z | `087b0d3fee50e6d0a6723559028bcbd198e097492009c118ae3054c0a265b8e6` |
| r5 | `.../R/variants/win64-lgpl-shared.sh` (blob `ff442198f9495fc8998306e7d220417a5f552a50`) | 200 | 21:51:45Z | `80faac85f472f075c56f7d93f41b345bdafa13b4b8510d84f2db28926193408a` |
| r6 | https://api.github.com/repos/FFmpeg/FFmpeg/git/ref/heads/release/9.0 | 200: `refs/heads/release/9.0` -> `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` | 21:51:54Z-21:51:55Z | `d5031494bb1a90d35ce3e5eedd3c5434f6aa48b359b138991c1cb3836c9ad3af` |
| r7 | https://api.github.com/repos/FFmpeg/FFmpeg/commits/46d8f462ee (`Accept: application/vnd.github.sha`) | 200: resolves to `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` | 21:51:55Z-21:51:56Z | `4b9426172be8211fb509414658197d02c920652a1f4b91edba76395d9b8253b5` |

Earlier local cache records reused (not re-fetched; local, uncommitted):

| Record | SHA-256 |
|---|---|
| Build-job log excerpts (job `111764257700`, ANSI-stripped, excerpts only) | `d582062d01662d397877c735f3d2babf19563ac6e4a4c26046fb763fd5a53a7c` |
| `build.yml` @ `R` | `77e9da9b021df58e659d72c9a6ea8af5da97d16878c4cee90b9658a64a8261d5` |
| Configure string extracted during archive inspection | `05c78f1ecaff75f95ef3ffb8647685124ae565b994f07fa6f10fcecc6e8af3fe` |
| Commit note for `46d8f462...` (commit date 2026-09-30T18:29:59Z) | `278b8fdbb7364ea384357ee37b59fc28be7502e95b65642fc2efcfcd7ad0e359` |
| `git compare` note (ahead 22 of base `ce8f11b9fac4cd7ccfb41ca7c01bc17f5cda8cc3`) | `54d03279c8e51545412e1b6ed5abfc23f5436a09bc8ac872f21b4b6c4b59384b` |

## Observed recipe behavior (proved from the recipe files above)

- `addins/9.0.sh` (r4) contains only an assignment of `GIT_BRANCH="release/9.0"`.
- `build.sh` (r3) defaults `FFMPEG_REPO` to `https://github.com/FFmpeg/FFmpeg.git`
  and generates a container script that runs
  `git clone --filter=blob:none --branch='$GIT_BRANCH' '$FFMPEG_REPO' ffmpeg`,
  then `./configure ... --extra-version="$(date +%Y%m%d)"`, `make`, `make install`.
- In the paths inspected (`build.sh`, `addins/9.0.sh`, `variants/win64-lgpl-shared.sh`)
  no checkout of a fixed commit SHA and no patch-application command on the FFmpeg
  tree was observed. The `--branch` form means the clone follows the branch tip.
- The r2 tree listing has a `patches/` directory with only `aom/` (one patch) and
  `aribb24/` (`12.patch`, `13.patch`, `17.patch`), and no `patches/ffmpeg*` entry or
  FFmpeg script in `scripts.d` by that listing. This supports "no FFmpeg patch files
  in the recipe tree"; it is **scoped to the examined files and the tree listing**.
  It does not exclude patches or edits introduced by files not read (for example
  `scripts.d` dependency scripts, `util/`, `defaults-lgpl-shared.sh`, hooks, or
  anything sourced at run time).
- `variants/win64-lgpl-shared.sh` (r5) sources `windows-install-shared.sh` and
  `defaults-lgpl-shared.sh`; those two were **not** read, so `FF_CONFIGURE` and any
  further transformations are unknown.

## Observed build-run facts already retained (local excerpts, cache above)

Recorded in the retained job-log excerpts: the checkout SHA printed by the job
(`9acad4a9...`), the image pull digest `sha256:e0b0c4e3ff1dc7f5529b6174398c212dfa1358ec9f9a802e22e5cacba872032b`,
the clone command line at `2026-10-05T12:54:33Z` with `--branch=release/9.0`, and
`BUILD_NAME=ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0` at
`2026-10-05T13:00:14Z`. The full log was fetched once earlier but only excerpts were
kept. The excerpts do **not** record: the full 40-hex FFmpeg commit, a clone/HEAD
SHA, `git describe` input, any configure or patch-related lines, or confirmation
that no patch/apply step ran. Absence of such lines in the excerpts is not evidence
of absence in the full log, which was not re-read.

## Actual-build correspondence

| Claim | Status |
|---|---|
| Run cloned FFmpeg branch `release/9.0` (clone line observed) | Observed (excerpt) |
| Recipe selects source by branch name, not commit, in inspected paths | Observed (r3, r4) |
| Source commit actually compiled is `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` | **Inferred, not proved** |
| FFmpeg tree unmodified by patches in the actual run | **Unproved** (recipe-file observation only, scoped as above) |
| Source tree/bytes retained or reproducible | Unknown; reproducibility not tested |

The commit inference combines: the abbreviated describe `g46d8f462ee` in the build
name (10 hex digits, a version string, not a checkout record); today's unique
resolution of that abbreviation (r7); the current head of `release/9.0` (r6); and the
commit date preceding the build. These are current-state facts and are not a record of
the branch tip at 2026-10-05T12:54:33Z; history rewrite or an unobserved intermediate
state is not excluded by them. Only a record taken at build time (for example the
clone's resolved HEAD) would prove the commit.

The string `extra-version=20261005` is observed in the configure string extracted from
the archive. That is the value the build recorded; it is **not** proof of the exact
calendar date of compilation (the clock and `date` evaluation inside the container were
not observed), though it matches the run time.

## Proposed source-retention checklist (development qualification)

A proposal for SP-02 development qualification, not a new owner approval gate.
Where downloads are needed, the bounded development downloads already authorized
apply; this docs task performed none.

1. FFmpeg commit `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` (git bundle or archive) with its tree SHA and license files, after confirming it is the built commit.
2. Recipe commit `9acad4a9ef1583096af7836cc1e9c8cbcb4d3950` archive, including files not yet read here.
3. Dependency sources at their recipe pins; which pins float is unknown and needs its own task.
4. Toolchain image manifest `sha256:e0b0c4e3ff1dc7f5529b6174398c212dfa1358ec9f9a802e22e5cacba872032b` and its base (`ubuntu:26.04` digest unknown).
5. The observed `extra-version` string and the release ZIP SHA-256 above.

The artifact expires 2026-10-19T12:17:37Z; GHCR digests may be pruned.

## Remains unknown (shipping NO-GO)

`FF_CONFIGURE` and dependency-script mechanics; the full set of patch or edit
paths in the recipe; the build-time FFmpeg commit; dependency source pins; runtime
behavior; license inventory and conclusions; source correspondence; reproducibility.
This document does not duplicate or change other SP-02 evidence work.
