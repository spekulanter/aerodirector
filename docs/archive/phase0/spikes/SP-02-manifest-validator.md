# SP-02 artifact-manifest validator preparation

Status: proposed build-tool contract, implementation awaiting coordinator
validation and independent cross-vendor re-review. This is preparation for SP-02, not a
passed SP-02 or a verified shipping artifact. It does not modify the accepted
[packaging ADR](../adr/0010-ffmpeg-artifact.md) or
[profile ADR](../adr/0043-open-source-license.md).

The stdlib-only Python validator at
[`tools/artifact_manifest/`](../../tools/artifact_manifest/README.md) consumes
supplied JSON only. Schema version 1 declares Windows x64, one build identity,
explicit LGPL/default or GPL/optional profile, pinned upstream archive/source
records, authored configure-option arrays, an explicit component list,
per-component ABI expectations, and matching EXE/DLL/header/import-library
inventory. Every file declares SHA-256, source/license provenance, notice and
replacement records. Strict required/unknown-field checks and cross-references
fail closed. Versioned results report structural validity separately from all
unverified real-world properties.

The README defines all exact fields, allowed conservative license labels,
configure-option grammar, cardinalities, name policy, result schema and error
codes. No guessed FFmpeg version or DLL-major set is hardcoded. The manifest
required component list is an author declaration, whose self-consistency alone does not
prove completeness. An independent API/CLI expected set can constrain the
declared inventory; matching remains no proof of policy correctness or actual
binary inventory completeness. Result version 2 records the constraint status
and explicitly reports no-policy component completeness as unverified. No raw
bindings, runtime loaders, platform path conversion or production integration
are added.

Validation performed in the temporary implementation copy on WSL/Linux:

- 84 collected Python `unittest` cases passed (the original 59 preserved),
  including independently authored synthetic LGPL, LGPL3 and separately declared GPL examples and negative
  parser/profile/license/build/provenance/inventory/name/hash/ABI cases,
  independent policy omission/extra/invalid/override regressions, CLI constraints,
  unknown/dependency enabling flags, assignments/contradictions and v3 evidence.
- `py_compile` for the validator and tests passed, with bytecode confined to
  `/tmp`.
- Incremental patch whitespace and application checks passed.

The positive fixtures use explicit SYNTHETIC labels, fake identities/hashes and
ABI tuples. An exit-0 result is `structurally_valid_unverified`, never a license,
ABI, Windows-runtime, capability or distribution approval. Root coordinator
must repeat tests after applying the patch. Cross-vendor saved-snapshot review
is still required before a focused PR. Cargo/TypeScript gates are inapplicable
to this documentation-only base and isolated Python tool; no unrelated repo
tests were run.

Remaining gates include the unfinished publisher/provenance investigation,
actual available coherent artifacts and pinned reproducible source/build
records, real binary hashes and per-file legal/notice/replacement audits,
native startup ABI checks (raw FFI confined to `aero-media`), clean Windows
install and DLL replacement behavior, and all SP-02 barcode decode, encoder
availability, GPU-less MF, quality/performance and hardware capability tests
in [ROADMAP](../ROADMAP.md). Structural consistency does not prove upstream
truth, license compatibility, patent rights, runtime ABI or redistribution
legality. No binaries were read, executed, downloaded or installed. Artifact
evidence references were not fetched; official FFmpeg textual primary sources
were inspected with the web tool as documented below.

## Independent review corrections and primary evidence

The first Kimi review reported one MAJOR and two MINOR findings despite its
APPROVE label. This correction adds independent expected-set constraints and
explicit no-policy limitations, restricts enabling switches to a documented
functional/profile/dependency set, rejects unsupported enabling declarations,
and preserves a distinction between distribution labels and configure evidence.

Primary sources accessed **2026-10-05**:

- [Official FFmpeg configure](https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/configure):
  help, GPL dependency list, conditional incompatible-dependency gate, and
  license selection logic. `libxvid` requires GPL; `libfdk_aac` has a conditional
  nonfree gate with GPL. Our policy conservatively declines the latter in both
  profiles rather than asserting every use is nonfree. Configure's GPL-alone
  result is v2-or-later, not GPL-2.1; version3 changes its reported version.
- [FFmpeg license checklist](https://ffmpeg.org/legal.html): source/build matching,
  shared-library and external-dependency obligations extend beyond declarations.

These mutable upstream pages document observed semantics, not a pinned release
artifact or validated version candidate. Distribution v3 labels do not establish
configure provenance; no version3 switch is inferred solely from them. Actual
source rights, configure evidence and redistribution justification remain
unverified. No legal approval or complete dependency/licensing engine is claimed.
