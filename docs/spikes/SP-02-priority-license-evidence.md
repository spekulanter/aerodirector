# SP-02 — Priority-component license evidence (gmp / aribb24 / opencore-amr / librist / mbedtls)

Status: read-only evidence preparation for the SP-02 licensing gate. This
document only records primary-source license/source evidence for five priority
components of the candidate BtbN LGPL shared FFmpeg build. It does **not** pass
SP-02, certify redistribution, or modify the accepted [packaging
ADR](../adr/0010-ffmpeg-artifact.md), [licensing ADR](../adr/0026-lgpl-default.md),
or [profile ADR](../adr/0043-open-source-license.md). Shipping remains **NO-GO**.

Evidence is archived outside the repository in the SP-02 off-repository
evidence cache (`REPORT.md`, `EVIDENCE.tsv`, `ADDENDUM-packet2.md`,
`ADDENDUM-packet3.md`, `btbn/`, `licenses/`, `patches/aribb24/`, `notes/`,
`mbedtls/`); its location is not part of this public record. This page commits
no upstream license, source or patch blobs; it links exact primary records and
reports full SHA-256 digests and access timestamps of the fetched text.

## 1. Recipe candidate vs proven build (do not conflate)

- The release tag `autobuild-2026-10-05-13-07` resolves (via
  [`git/ref/tags`](https://api.github.com/repos/BtbN/FFmpeg-Builds/git/ref/tags/autobuild-2026-10-05-13-07))
  to BtbN commit
  **`9acad4a9ef1583096af7836cc1e9c8cbcb4d3950`** — the **recipe candidate**.
- The tag is created with `gh release create --target master`
  ([`build.yml`](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/.github/workflows/build.yml)),
  while the build job checks out the workflow default ref. The published
  binaries are therefore **not proven** to be built from `9acad4a…`; every
  revision below is recipe/candidate evidence only.
- No binary execution, static import inspection, or build was performed.

## 2. Priority-component groups, pins and grants

All recipe files below are at
`https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/…`
(script `SCRIPT_REPO` : line 3, `SCRIPT_COMMIT` : line 4).

| Group | Recipe file | Upstream repo | Pinned ref | License grant evidence at that ref (file grant, SHA-256) | Scope / gaps |
|---|---|---|---|---|---|
| 1. gmp | `scripts.d/25-gmp.sh` | `github.com/BtbN/gmplib` (third-party mirror) | commit `763b40df71c0f4d5f5d7b33dc55038c8c9377ecf` | `README` grants **LGPL-3.0-or-later OR GPL-2.0-or-later**, "or both in parallel" — `5e9f9325fd702bc4bcda27d7a78fea88a2a09fa39b4b15ac7b9b205e0863dc7e`; `COPYING.LESSERv3` = LGPL v3 text — `a853c2ffec17057872340eee242ae4d96cbf2b520ae27d903e1b2fef1a5f9d1c` | `COPYING` at mirror root returned HTTP 404; mirror commit to GNU gmp release/VCS mapping **unresolved** |
| 2. libaribb24 | `scripts.d/50-libaribb24.sh` | `github.com/nkoriyama/aribb24` | commit `5e9be272f96e00f15a2f3c5f8ba7e124862aec38` | repo `COPYING` = LGPL v3 text — `da7eabb7bafdf7d3ae5e9f223aa5bdc1eece45ac569dc21b3b037520b4464768`; `src/drcs.h` header grant = **LGPL-2.1-or-later** — `52747dd5b9a8ee8ea694107a286d753d93de593a5b5661015a6dff8816af45a9`; `configure.ac` carries **no** license grant — `6a282073451686c92b647898a62a2d6fdb309dfb959cb6bf204c7c257f745f85` | grants differ by scope; no single component-wide SPDX asserted (see §3); recipe applies `patches/aribb24/{12,13,17}.patch` (code-only, §4) and bumps 1.0.3→1.0.4 |
| 3. libopencore-amrnb + libopencore-amrwb | `scripts.d/50-opencore-amr.sh` | `git.code.sf.net/p/opencore-amr/code` (SourceForge git commit) | commit `7dba8c32238418ce0b316a852b2224df586ca896` | root `LICENSE` = **Apache-2.0** — `8b3f1762349248d444ab9acbafe73941254e36e1064954da56bb9ddbd5873ddb` | **one shared** recipe pin and **examined root `LICENSE`** cover **both** nb+wb; per-file grants not fully audited; build enables `--enable-amrnb-encoder --enable-amrnb-decoder` |
| 4. librist (host of mbedtls) | `scripts.d/50-librist/50-librist.sh` | `code.videolan.org/rist/librist` | commit `4f45ef8f78983892d52ccd52d9f675435b23738f` | `COPYING` = **BSD-2-Clause** — `b9841591a3452ee30033d8e3586c7b1244a0b2fc1dc6cb04576957c313cb2792` | builds `-Duse_mbedtls=true -Dbuiltin_mbedtls=false`, static default-library; consumes external mbedtls |
| 5. mbedtls (transitive via librist) | `scripts.d/50-librist/40-mbedtls.sh` | `github.com/Mbed-TLS/mbedtls` (was `ARMmbed/mbedtls`) | **tag** `v4.2.0` (not a commit; `SCRIPT_TAGFILTER="v4.*"`) | `LICENSE` = **dual Apache-2.0 OR GPL-2.0-or-later** — `9b405ef4c89342f5eae1dd828882f931747f71001cfba7d114801039b52ad09b` | tag→commit resolution and submodule pins observed (§5); actual build bytes not proven |

## 3. libaribb24 grant scope (careful reading)

LGPL **2.1-or-later** (the `src/drcs.h` header) explicitly permits a later LGPL
version, so an LGPL v3 `COPYING` next to an LGPL-2.1-or-later header does **not
by itself prove a contradiction or non-compliance**. Per-file grants, not a
component-wide label, are recorded:

- repo root `COPYING`: LGPL v3 text (fetched digest above; version selector
  "only"/"or-later" not stated in the file itself).
- `src/drcs.h` header: "LGPL … version 2.1 of the License, or (at your option)
  any later version" → LGPL-2.1-or-later.
- `configure.ac`: build metadata only, no grant.

Among the files examined, no single authoritative project notice resolves the
intended expression (the fetched `README.md` contains no license statement, so
absence in files outside this examined set is not claimed). A component-wide
SPDX (e.g. `LGPL-2.1-or-later` vs `LGPL-3.0-only`) is **not asserted** here;
the exact permitted expression stays an exact unknown.

## 4. Recipe patches (libaribb24) — code-only

Patch digests (recipe candidate): `12.patch`
`9059639e9577b123ac4ab3b53771e947b791c42d07b0444cf90e82f563d6d261`,
`13.patch` `4812661f1c77ec06a5a12548f166ac8646d4c7c1574848a005f0578f3d8cfc7c`,
`17.patch` `1a4fc77f677a6ff87d024e3a218186160b23620c84dbd791ec5c425de0a8e6c2`
(under `patches/aribb24/`). Hunks touch only `src/decoder_macro.h`,
`src/decoder.c`, `src/drcs.c/h`, `src/parser.c`; **no hunk touches a license
header, `COPYING`, `README` or `configure.ac` license text**. Patch diff content
is not reproduced here (no upstream blobs); it is archived and hashed in the
evidence cache.

## 5. mbedtls tag resolution and submodule pins

- Observed (GitHub API, 2026-10-06): tag `v4.2.0` resolves to commit
  **`ece41aa84d7879d7e55c59e955a5884b541f7f3b`** (committer
  2026-07-01T11:00:14Z), tree `d15ad46c81b45b3ce8ffeb42c74e32ffa4573716`
  (commit JSON digest `10783287d772239348721d4caf93e49b8df232d1b0f3d7c15da2d50cd794d80c`).
- The tree contains **two gitlink entries (mode `160000`) that pin submodule
  commits in the superproject**: `framework` → `dde0c4a0e448a0552f18817dcea633bb851fd288`,
  `tf-psa-crypto` → `73c5da561c8e5253db7b1fb440eda86fde8d8024`
  (tree JSON digest `08a0afd68e86e042bd19926155da4acc228c8ad03bc580dfbf6b10f8a666e822`).
  `git submodule update` checks out these exact SHAs, so submodule revisions are
  **pinned by gitlinks**, not floating HEAD.
- `.gitmodules` at `ece41aa84d7879d7e55c59e955a5884b541f7f3b` (`b380594c1a9ddedd2a43f1546a4c6c29d8ead40ca6d2fe81472feee9dd5a6014`):
  `framework` → `Mbed-TLS/mbedtls-framework`, `tf-psa-crypto` → `Mbed-TLS/TF-PSA-Crypto.git`.
  Submodule `LICENSE` files at the pinned gitlink commits both declare **dual
  Apache-2.0 OR GPL-2.0-or-later**
  (`11402351e38392230bb8934ba1095c0c0049a296c0f8821f76e4672dff54b490`,
  `da8c58f05f135a9d15e9ffad4ecf854cfcc1f014c8abfd75ba05f62630ccc118`).
- Distinctions kept: **observed resolution** (tag→commit, gitlinks, licenses) is
  a recipe-record fact; the **floating tag** (`v4.2.0`, `SCRIPT_TAGFILTER "v4.*"`)
  may repin in a future recipe; and **no proven actual build bytes**.

## 6. Cancelled/withdrawn claims from prior reports

The following statements from earlier notes are corrected and must not be cited:

- `--pkg-config-flags=--static` and the 7-DLL listing do **not** prove every
  external is statically linked or that the component closure is complete;
  they are configuration/listing evidence only.
- FFmpeg `EXTERNAL_LIBRARY_GPL_LIST` / `NONFREE_LIST` membership is
  configuration evidence, not positive proof of binary absence of GPL/nonfree
  code.
- The release having no source/notice asset is a release observation, not proof
  that corresponding source is unobtainable elsewhere.
- The earlier "44 external / 20 non-list" counts are withdrawn as unvalidated
  (duplicate/non-list overlap); no disjoint enumeration is claimed.
- The earlier claim that mbedtls "submodule revisions are unpinned" is
  withdrawn: gitlinks in the resolved mbedtls commit pin the submodule SHAs.

## 7. Remaining gaps (exact unknowns)

- **Source correspondence:** recipe pins exist per component, but no source or
  notice archive is shipped by the BtbN release; the binary↔revision
  correspondence is unproven (needs static inspection, out of scope here).
- **Notices/relink:** the artifact contains no third-party notices (only FFmpeg
  `LICENSE.txt`, LGPL v3); LGPL relink/source-offer obligations for any
  third-party components that may be linked are not audited here, and the exact
  linkage of third-party components remains unverified.
- **Full qualification:** complete component closure, native ABI checks, runtime
  behavior and encode/decode quality all remain unverified (separate SP-02
  gates, out of scope for this evidence record).
- **libaribb24 intended SPDX** unresolved (per-file grants recorded instead).
- **gmp** mirror→GNU mapping unresolved; `COPYING` text absent at mirror root.
- **mbedtls** nested submodules under `framework` / `tf-psa-crypto` not
  traversed; only their top-level `LICENSE` grants are recorded.

## 8. Primary records ledger (sanitized; full digests)

Accessed 2026-10-06 (packet windows: 21:38:00–21:39:17Z, 21:39:30–21:40:58Z,
21:44:30–21:45:27Z UTC). Script/recipe URLs all under the BtbN candidate commit
`9acad4a9ef1583096af7836cc1e9c8cbcb4d3950`.

| Component | Primary record (URL at pinned ref) | Result | SHA-256 |
|---|---|---|---|
| gmp | `raw.githubusercontent.com/BtbN/gmplib/763b40df71c0f4d5f5d7b33dc55038c8c9377ecf/README` | 200 | `5e9f9325fd702bc4bcda27d7a78fea88a2a09fa39b4b15ac7b9b205e0863dc7e` |
| gmp | `raw.githubusercontent.com/BtbN/gmplib/763b40df71c0f4d5f5d7b33dc55038c8c9377ecf/COPYING.LESSERv3` | 200 | `a853c2ffec17057872340eee242ae4d96cbf2b520ae27d903e1b2fef1a5f9d1c` |
| gmp | `raw.githubusercontent.com/BtbN/gmplib/763b40df71c0f4d5f5d7b33dc55038c8c9377ecf/COPYING` | 404 | — (failed fetch) |
| libaribb24 | `raw.githubusercontent.com/nkoriyama/aribb24/5e9be272f96e00f15a2f3c5f8ba7e124862aec38/COPYING` | 200 | `da7eabb7bafdf7d3ae5e9f223aa5bdc1eece45ac569dc21b3b037520b4464768` |
| libaribb24 | `raw.githubusercontent.com/nkoriyama/aribb24/5e9be272f96e00f15a2f3c5f8ba7e124862aec38/src/drcs.h` | 200 | `52747dd5b9a8ee8ea694107a286d753d93de593a5b5661015a6dff8816af45a9` |
| libaribb24 | `raw.githubusercontent.com/nkoriyama/aribb24/5e9be272f96e00f15a2f3c5f8ba7e124862aec38/README.md` | 200 | `a9d5a0c8c8824d792cc57198f251c723b7ce69183efbc3a80de6384e0e60002c` |
| libaribb24 | `raw.githubusercontent.com/nkoriyama/aribb24/5e9be272f96e00f15a2f3c5f8ba7e124862aec38/configure.ac` | 200 | `6a282073451686c92b647898a62a2d6fdb309dfb959cb6bf204c7c257f745f85` |
| libaribb24 (recipe) | `raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/patches/aribb24/12.patch`, `raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/patches/aribb24/13.patch`, `raw.githubusercontent.com/BtbN/FFmpeg-Builds/9acad4a9ef1583096af7836cc1e9c8cbcb4d3950/patches/aribb24/17.patch` | 200 ×3 | `9059639e9577b123ac4ab3b53771e947b791c42d07b0444cf90e82f563d6d261`, `4812661f1c77ec06a5a12548f166ac8646d4c7c1574848a005f0578f3d8cfc7c`, `1a4fc77f677a6ff87d024e3a218186160b23620c84dbd791ec5c425de0a8e6c2` |
| opencore-amr | `sourceforge.net/p/opencore-amr/code/ci/7dba8c32238418ce0b316a852b2224df586ca896/tree/LICENSE?format=raw` | 200 | `8b3f1762349248d444ab9acbafe73941254e36e1064954da56bb9ddbd5873ddb` |
| librist | `code.videolan.org/rist/librist/-/raw/4f45ef8f78983892d52ccd52d9f675435b23738f/COPYING` | 200 | `b9841591a3452ee30033d8e3586c7b1244a0b2fc1dc6cb04576957c313cb2792` |
| mbedtls | `raw.githubusercontent.com/Mbed-TLS/mbedtls/ece41aa84d7879d7e55c59e955a5884b541f7f3b/LICENSE` (content fetched via the tag `v4.2.0`, which resolves to that commit) | 200 | `9b405ef4c89342f5eae1dd828882f931747f71001cfba7d114801039b52ad09b` |
| mbedtls | `api.github.com/repos/Mbed-TLS/mbedtls/commits/v4.2.0` (tag→commit resolution) | 200 | `10783287d772239348721d4caf93e49b8df232d1b0f3d7c15da2d50cd794d80c` |
| mbedtls | `api.github.com/repos/Mbed-TLS/mbedtls/git/trees/d15ad46c81b45b3ce8ffeb42c74e32ffa4573716?recursive=1` (gitlinks) | 200 | `08a0afd68e86e042bd19926155da4acc228c8ad03bc580dfbf6b10f8a666e822` |
| mbedtls | `raw.githubusercontent.com/Mbed-TLS/mbedtls/ece41aa84d7879d7e55c59e955a5884b541f7f3b/.gitmodules` | 200 | `b380594c1a9ddedd2a43f1546a4c6c29d8ead40ca6d2fe81472feee9dd5a6014` |
| mbedtls-framework | `raw.githubusercontent.com/Mbed-TLS/mbedtls-framework/dde0c4a0e448a0552f18817dcea633bb851fd288/LICENSE` | 200 | `11402351e38392230bb8934ba1095c0c0049a296c0f8821f76e4672dff54b490` |
| TF-PSA-Crypto | `raw.githubusercontent.com/Mbed-TLS/TF-PSA-Crypto/73c5da561c8e5253db7b1fb440eda86fde8d8024/LICENSE` | 200 | `da8c58f05f135a9d15e9ffad4ecf854cfcc1f014c8abfd75ba05f62630ccc118` |

The ledger URLs above are self-contained and use full pinned-revision SHAs;
resolving them does not depend on any uncommitted file. No emails or personal
identifiers are reproduced.

## 9. Scope of this document and review

Docs-only; no code, tooling, CI, schema or dependency changes. Passed local
gates: docs-only diff, `git diff --check`, ledger/link consistency check, and
sanitization (no upstream blobs, no emails). Independent cross-vendor review
follows; this document does not self-certify. Shipping remains **NO-GO** until
the SP-02 artifact, ABI, capability and licensing gates pass.