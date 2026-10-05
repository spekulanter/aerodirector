# Proposed FFmpeg artifact manifest validator

This is a stdlib-only Python build-tool experiment for SP-02. It validates
supplied JSON text. It does not inspect artifact files, hash binaries, fetch
references, launch processes, load DLLs, or assess actual licensing compliance.
It has no production integration. The schema is proposed and awaiting
cross-vendor review, not an accepted architecture change.

Run from the repository root with Python 3.10 or newer:

```sh
python3 tools/artifact_manifest/validator.py < supplied-manifest.json
python3 -m unittest discover -s tools/artifact_manifest -p 'test_*.py' -v
```

The CLI accepts standard input only, writes one JSON result and exits 0 for
structural validity or 1 for invalid input. Exit 0 never authorizes distribution.
The Python API is `validate_json(text, *, expected_components=None) -> ValidationResult`. Its frozen result
and issues can be serialized with `result.to_dict()`. The result is version 2 (manifest schema remains version 1);
status is `invalid` or `structurally_valid_unverified`. `unverified` always lists
provenance, actual hashes, runtime ABI, capabilities, Windows tests and
redistribution legality, dependency closure and configure-license evidence.
Inventory limitations are described below. The validator returns the first error, with a stable
code, JSON Pointer field path (empty for the document root), and a message that
does not echo field values. Duplicate JSON keys are rejected, including keys
that differ only by Unicode case folding. Unknown fields fail closed.

## Independent inventory constraint and result version 2

The manifest-authored `required_components` list proves only declared-set
self-consistency. For example, an avutil-only synthetic manifest can be internally
consistent while omitting libraries needed by a real FFmpeg build. Without a
separate policy, `inventory_constraint_status` is `not_supplied`,
`expected_components` is null, the summary says **declared-set self-consistency
only**, and `unverified` explicitly includes `component_completeness`.

A trusted build/audit caller may supply an independent expected set:

```python
validate_json(text, expected_components=frozenset({'avcodec', 'avformat', 'avutil'}))
```

This is a **synthetic example constraint**, not a complete release inventory.
Supply the actual audited set appropriate to the pinned build. The API accepts
a nonempty list, tuple, set or frozenset of unique valid lowercase component
identities. `None` means no policy; empty, malformed or duplicate collections
fail with `INVENTORY_POLICY` at `/external_inventory_policy` (the API policy
input, not a manifest field). A snapshot is taken before parsing the manifest.
The manifest cannot introduce or override policy: fields such as
`expected_components` fail the strict manifest schema.

CLI identities are provided outside the JSON, using repeated exact options:

```sh
python3 tools/artifact_manifest/validator.py --expected-component avcodec --expected-component avformat --expected-component avutil < supplied-manifest.json
```

No policy file is opened. The CLI identities are also a synthetic example,
not an endorsed FFmpeg library list. Missing option values or unsupported
arguments produce structured `CLI_ARGUMENT` errors and exit 1.

After the entire manifest validates, a supplied policy is compared with the
complete declared set. Missing or extra components fail with
`EXTERNAL_COMPONENT_SET`. Result version 2 adds `inventory_constraint_status`
(`not_supplied`, `invalid_policy`, `not_checked`, `mismatched`, or `matched`) and
`expected_components` (sorted policy identities or null). `not_checked` means
manifest validation failed before comparison. A matched constraint only proves
set equality; `unverified` still includes `inventory_policy_correctness` and
`binary_inventory_completeness`. The tool cannot establish whether its caller's
policy is correct, complete or audited, or whether binaries match declarations.
No FFmpeg library inventory or ABI versions are guessed or hardcoded.

## Proposed schema version 1

All fields below are mandatory. Objects accept only the listed fields. Arrays
are nonempty; `files[].component` is the only nullable field. There is no shell
command, free-form extra configuration object, or dependency on installed tools.

| Object | Fields and constraints |
| --- | --- |
| Root | `schema_version`: integer 1, excluding booleans; `target`: `windows-x64`; `profile`: `lgpl` or `gpl`; `build`, `sources`, `required_components`, `components`, `files` as below. |
| `build` | `id`: identity; `upstream_version`: authored version label; `upstream_source_id`: source identity whose `project` is exactly `FFmpeg`; `arguments`: individual authored configure options; `evidence_ref`: build evidence reference; `distribution_license`: profile license label. |
| `sources[]` | `id`: unique identity; `project`, `revision`, `archive_ref`, `evidence_ref`: nonempty evidence text; `archive_sha256`: declared SHA-256 of the pinned archive; `license`: allowed label. Source identity is pinned by the declared archive digest as well as authored revision, whose truth is unverified. No reference is dereferenced. |
| `required_components[]` | Unique component identities; must equal the complete `components[].id` set. This authored list is authoritative for this narrow validator, and must be audited against the actual artifact. No library set is guessed from an FFmpeg version. |
| `components[]` | `id`: unique identity; `build_id`: root build identity; `source_id`: existing source identity; `license`: same declaration as referenced source; `abi`: object described below. |
| `components[].abi` | `version`: `[major, minor, patch]` integers (no booleans/floats), each 0–65535, major positive; `evidence_ref`: ABI expectation evidence. No DLL major is inferred from its filename or verified against this tuple. |
| `files[]` | `name`: globally unique Windows-relative ASCII leaf name; `role`: `exe`, `dll`, `header` or `import_library`; `component`: identity for library files, null for EXEs; `build_id`: root build identity; `source_id`: existing source identity; `license`: referenced source's declared license; `sha256`: declared digest; `notices_ref`, `replacement_ref`: mandatory evidence references. |

Identities are lowercase ASCII `[a-z][a-z0-9_-]{0,63}`. Evidence text must be
trimmed, nonempty, at most 2048 characters, without control characters or
surrogate code points. These fields are evidence references, not file access
instructions. SHA-256 fields contain exactly 64 hexadecimal characters.

Every component needs exactly one DLL, exactly one `.lib` import library and
at least one `.h` header. Each file's component/source/license association must
match the declared component. Multiple headers are allowed; multiple DLLs or
import libraries for a component are rejected. `ffmpeg.exe` and `ffprobe.exe`
are both required, using the upstream source identity and null component; no
other EXEs are accepted. All artifacts and components have the same build ID.
Every source record must be referenced. None of these declarations proves that
the files actually belong to that build or that the ABI tuple is correct.

Leaf names use the intentionally narrow ASCII set letters, digits, underscore,
hyphen, dot and internal spaces, with length 1–240. Separators, colon/ADS,
non-ASCII names, leading spaces, trailing dots/spaces and reserved device stems
(`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, including extensions)
are rejected. This restriction avoids Unicode/Windows name equivalence guesses.
Filenames differing only in ASCII case are duplicates. It does not validate
paths, short-name aliases, installed filesystem identities or containment;
those remain platform/packaging responsibilities. Header inventory is flattened
into unique leaf names for this proposed manifest; original include-directory
layout is outside this contract.

## Profile declarations

The small conservative label set is deliberate; unsupported labels or SPDX
expressions require a reviewed schema update, rather than a guessed approval:

- Both profiles: `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `Zlib`,
  `Apache-2.0`, `LGPL-2.1-or-later`, `LGPL-3.0-or-later`.
- Separately declared `gpl` profile additionally: `GPL-3.0-only`,
  `GPL-3.0-or-later`.
- Default `lgpl` distribution license must be one of the two LGPL labels;
  optional `gpl` distribution license must be one of the two GPLv3 labels.

GPLv2-only, AGPL, non-commercial licenses and every unrecognized label are
excluded. The GPL profile is a separate artifact manifest, not a runtime
checkbox. LGPL-3 sources and `--enable-version3` contradict an LGPL-2.1
distribution declaration and are rejected. License labels for a file and
component must exactly match the referenced source declaration. This
conservative equality rule may exclude real multi-license archives; it does
not replace a per-file legal audit or prove compatibility, patent rights or
redistribution legality.

`build.arguments` records configure options as data. Each item uses
`--lowercase-option` optionally followed by `=` and nonempty ASCII letters,
digits or `_./:+,=%-`. Whitespace and shell syntax are rejected. There is no
execution path. Repeated option names and contradictory enable/disable pairs
are rejected. Enable/disable switches accept exact flag forms, not assignments
such as `--enable-libxvid=no`. Shared output requires exact `--enable-shared` and
no `--disable-shared`. Other valued options remain unaudited authored data.

The explicit functional enabling set is `shared`, `static`, `small`, `gray`,
`runtime-cpudetect`, `asm`, `optimizations`, `debug`, `stripping`, `doc`, `ffmpeg`,
`ffprobe`, `avcodec`, `avformat`, `avutil`, `avfilter`, `avdevice`, `swscale`,
`swresample`, `network`. `version3` is accepted subject to the declared LGPL
version consistency rule. `gpl` requires the separate GPL profile. Dependency
enabling is narrowly supported for `libx264`, `libx265`, `libxvid` in that profile
only; this does not audit the actual dependencies or prove their provenance.

Unknown enabling switches, including other dependencies, internal license
switches and individual component selectors, fail with
`UNAUDITED_ENABLE_FLAG` rather than receiving an implied licensing approval.
This deliberately limited contract may reject valid real configurations.
Exact disabling switches remain authored data; assigned forms fail closed.
Every profile rejects `--enable-nonfree` and conservatively declines enabling
`libfdk-aac`, `decklink` or `libmpeghdec`, including assigned forms. These
rejections express this tool's policy, not blanket legal classifications.

Primary-source checks on **2026-10-05** found `libxvid` in FFmpeg's GPL dependency
group. Its `libfdk_aac` group requires the nonfree gate conditionally when GPL is
enabled; this validator declines that group in both profiles. Configure reports
GPLv2-or-later for GPL alone and a v3 result when `version3` is enabled; the
review's GPL-2.1 wording is incorrect. These are configure semantics, not a
compatibility audit. See the official
[configure source](https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/configure).

A GPLv3 distribution label alone does not prove which configure flags were
used or justify actual source/license declarations. The schema therefore does
not infer a required `--enable-version3` solely from an authored v3 distribution
label. It still rejects explicit `--enable-version3` with an LGPL-2.1
distribution declaration and all contradictory enable/disable pairs. Results
always mark `configure_license_evidence` unverified: actual configure output,
corresponding pinned sources, and any distribution/relicensing justification
must be separately audited. This is not a claim that any source can be
relicensed or that every v3-labelled artifact is distributable.

FFmpeg's official
[license checklist](https://ffmpeg.org/legal.html) describes source/build,
DLL linking and external-library obligations beyond flag labels. Passing this
validator does not establish those obligations, legal compatibility or rights.

## Examples, errors and remaining gates

`test_validator.py` contains independently authored, clearly **SYNTHETIC**
LGPL/LGPL3/GPL examples with fake archive/file hashes and fake ABI versions.
They are structural test data, never release-ready manifests. Negative examples
exercise malformed JSON, duplicate keys, wrong types/versions/target/profile,
forbidden flags and labels, missing provenance, inconsistent builds and
component sets, missing roles/tools, filename attacks, hashes and ABI tuples.
Tests do not generate their manifests using the validator. Added regressions
reproduce avutil-only omission with/without an external constraint, CLI policy
checks, policy override attempts, xvid/fdk enabling declarations, unknown
dependency switches, assignments/contradictions and v3 evidence boundaries.

Codes are `JSON`, `JSON_LIMIT`, `DUPLICATE_KEY`, `TYPE`, `MISSING_FIELD`,
`UNKNOWN_FIELD`, `TEXT`, `IDENTIFIER`, `ARRAY`, `SHA256`, `LICENSE`,
`UNSAFE_NAME`, `BUILD_MISMATCH`, `SOURCE_REFERENCE`, `LICENSE_MISMATCH`,
`UNSUPPORTED_VERSION`, `TARGET`, `PROFILE`, `DISTRIBUTION_LICENSE`,
`BUILD_ARGUMENT`, `DUPLICATE_FLAG`, `FORBIDDEN_FLAG`, `SHARED_REQUIRED`,
`PROFILE_FLAGS`, `DUPLICATE_SOURCE`, `UPSTREAM_SOURCE`, `DUPLICATE_COMPONENT`,
`ABI`, `COMPONENT_SET`, `DUPLICATE_FILE`, `ROLE`, `TOOL_INVENTORY`,
`COMPONENT_REFERENCE`, `COMPONENT_PROVENANCE`, `ROLE_EXTENSION`,
`COMPONENT_INVENTORY`, `UNREFERENCED_SOURCE`, `INVENTORY_POLICY`,
`EXTERNAL_COMPONENT_SET`, `UNAUDITED_ENABLE_FLAG`, `CONTRADICTORY_FLAG`,
`CLI_ARGUMENT`.

Input is limited to 2,000,000 characters. Parser recursion limits reject deeply
nested JSON. Error messages do not include input values; field paths identify
keys, so callers still need normal diagnostic sanitization for supplied keys.

The publisher/provenance audit, reproducible pinned source/build evidence,
actual per-file hashing and licensing review, notices and replacement-rights
audit, native startup ABI checks inside `aero-media`, clean Windows installs,
FFmpeg execution and codec quality/performance/hardware tests remain unverified.
See [the spike report](../../docs/spikes/SP-02-manifest-validator.md).
