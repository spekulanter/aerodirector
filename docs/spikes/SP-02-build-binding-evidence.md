# SP-02 build-binding evidence: BtbN win64 LGPL shared 9.0 archive

Status: evidence record only. **Shipping remains NO-GO.** This document adopts no
binary, changes no dependency or configuration, and says nothing about
per-component licence correspondence (tracked separately). It is independent
of the separate inspected-archive report.

## Subject

| Item | Value |
|---|---|
| Release | [`autobuild-2026-10-05-13-07`](https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-10-05-13-07) (tag target `master`, created 2026-10-05T13:08:43Z) |
| Asset | `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` |
| Asset SHA256 / size | `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` / 77229628 B |
| Asset hash sources | local download hash, release API digest and the release `checksums.sha256` entry all agree (earlier local qualification) |

## Observed association (all from public GitHub/GHCR records)

| Item | Value | Source |
|---|---|---|
| Workflow run | `37308523891`, "Build FFmpeg", event `schedule`, run #3162 attempt 1, success, created 2026-10-05T12:17:37Z | [run](https://github.com/BtbN/FFmpeg-Builds/actions/runs/37308523891); API `GET /repos/BtbN/FFmpeg-Builds/actions/runs/37308523891` |
| Run head SHA | `9acad4a9ef1583096af7836cc1e9c8cbcb4d3950` (branch `master`; head commit time 2026-10-03T13:35:22Z) | run API; [commit](https://github.com/BtbN/FFmpeg-Builds/commit/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950) |
| Build job | `111764257700`, "Build ffmpeg (win64, lgpl-shared 9.0)", 2026-10-05T12:53:04Z to 13:00:37Z, success | `GET .../actions/runs/37308523891/jobs` |
| Checkout in that job | job log: `git checkout -B master refs/remotes/origin/master`, then `git log -1 --format=%H` printed `9acad4a9ef1583096af7836cc1e9c8cbcb4d3950` | job log (excerpt only retained outside the repo) |
| Artifact | id `11345899870`, name `ffmpeg-win64-lgpl-shared-9.0`, size 77085208 B, created 2026-10-05T13:00:34Z, expires 2026-10-19T12:17:37Z, not expired at check | [artifact](https://github.com/BtbN/FFmpeg-Builds/actions/runs/37308523891/artifacts/11345899870); API `GET .../actions/artifacts/11345899870` |
| Artifact outer SHA256 | `e57853eb32052237b2c8fcad16a6b9ec969a42f5abee7e306aa967eb657675ce` | API `digest`; the build job log line "SHA256 digest of uploaded artifact" gives the same value |
| Artifact to run linkage | API `workflow_run`: run `37308523891`, head SHA `9acad4a9…`, branch `master` | artifact API |

## Payload equality

The artifact was downloaded once via the official API (`GET .../actions/artifacts/11345899870/zip`, authenticated `gh`) into an owned cache outside the repository. Nothing was extracted or executed.

- Outer file: 77085208 B, SHA256 `e57853eb32052237b2c8fcad16a6b9ec969a42f5abee7e306aa967eb657675ce`. Equal to the API metadata digest.
- Entries:

| Entry | Size | SHA256 (streamed) |
|---|---|---|
| `ffmpeg-n9.0.2-22-g46d8f462ee-win64-lgpl-shared-9.0.zip` | 77229628 | `a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` |
| `win64-lgpl-shared-9.0.txt` | 55 | `dc184dd7c3dd709c758df1fe9ac85b5805a3a4023d9f1b07e12382602223f882` |

- The inner release-named ZIP equals the cached release asset in size and SHA256. The artifact stored the release ZIP itself, so this is container equality, not merely payload equality.

**What this proves:** the byte-identical release asset is stored as artifact `11345899870` of run `37308523891` (per GitHub metadata). **What it does not prove:** that the run compiled those bytes exclusively from particular sources, with no cache reuse, or that `gh release create` uploaded this artifact (the bytes are identical and the workflow design says it does; that step's log was not read).

## Toolchain image (directly observed log lines only)

| Item | Value | Source |
|---|---|---|
| Image pulled by the build job | `ghcr.io/btbn/ffmpeg-builds/win64-lgpl-shared-9.0:latest`, `Digest: sha256:e0b0c4e3ff1dc7f5529b6174398c212dfa1358ec9f9a802e22e5cacba872032b` | build job `111764257700` log |
| Same digest pushed in the same run | variant job `111759902446` ("Build target-variant image (ubuntu-latest, win64, lgpl-shared 9.0)") logged `pushing manifest for …win64-lgpl-shared-9.0:latest@sha256:e0b0c4e3…` and `containerimage.digest` equal to it | variant job log |
| Parent image named by that variant job | `ghcr.io/btbn/ffmpeg-builds/base-win64:latest@sha256:f27c68da9e353b5fcef0396fb5d5112b969eb6c9fb02e8df484c0fea130016e7` | variant job log |
| Registry existence | both manifests returned anonymously from GHCR at 2026-10-06T21:45Z; the workflow prunes untagged images, so retention is not assured | GHCR registry API |

The full layer chain, the `base` image digest seen in the variant log (`1f0d623e6c08e15e77e8cf00b0769f0e0e9a19915ffb901f423b5791287fffd5`) and its exact relation to `base-win64` are **not** established here.

## Attestation lookup

`GET /repos/BtbN/FFmpeg-Builds/attestations/sha256:a299f84209d0b374fdc17bc8a234bbf4942f279f4ada67dc21a62de69b6e9933` returned HTTP 404, and the workflow file at `9acad4a…` contains no attestation step. This means **no attestation was found by this lookup**. It is not proof that none exists elsewhere, and nothing here is signed provenance or a certification.

## Unknowns (preserved)

- Digest of the upstream `ubuntu:26.04` used by the `base` image (`images/base/Dockerfile` at `9acad4a…` says `FROM ubuntu:26.04`, a mutable tag); the base-image job log was not read.
- Full FFmpeg source commit as printed in-log, applied patches, and per-dependency source pins. The job log shows `git clone --filter=blob:none --branch=release/9.0 https://github.com/FFmpeg/FFmpeg.git` and build name `n9.0.2-22-g46d8f462ee`; the full commit `46d8f462eeb87ee1f704d8c44a0ee24fca471ad1` comes from earlier cached notes, not from this job log.
- Per-component licence and source correspondence, native ABI, runtime behaviour and output quality.
- The 12 MB-class job logs are not retained; only short excerpts were taken.

## Provenance and limits

Evidence was collected read-only on 2026-10-06 (UTC): run/jobs/artifact/workflow-file metadata about 21:43Z, job-log excerpts 21:44Z, GHCR manifests 21:45Z, artifact metadata 21:46:39Z, artifact download 21:46:43Z, attestation lookup 21:47:34Z. The first round used 12 requests and the artifact round 3 API calls; the run-list query returned one run in the creation-time window, which was how the run was first selected, and the payload equality above now supersedes that timing association.

The downloaded artifact is kept in a local cache outside the repository and **expires on GitHub on 2026-10-19T12:17:37Z**; GHCR digests may be pruned earlier. No raw logs, signed URLs, tokens, response headers or binaries are committed. Anyone re-verifying must fetch the public URLs above with their own access.
