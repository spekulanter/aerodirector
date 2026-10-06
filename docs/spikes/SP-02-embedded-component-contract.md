# SP-02 embedded-component manifest contract proposal

Status: proposal, not accepted, not implemented.

## Problem Statement

We need a way to declare statically linked or embedded third-party components (such as a codec library built statically and embedded inside `avcodec.dll`) in the artifact manifest. These embedded components do not ship as standalone DLLs or import libraries, but their licensing, notices, and source provenance obligations still apply and must be propagated. The current v1 schema cannot represent a third-party component that has zero own shipped files.

## Current Schema Facts

Based on the stdlib-only Python validator in `tools/artifact_manifest/validator.py`:
- A third-party source is reachable only via a component or a non-EXE file (EXEs must use the `upstream_source_id`): `validator.py:234`, `validator.py:226`, and for the component-source path `validator.py:252`.
- Components require exactly one DLL, one import library, and at least one header: `validator.py:213` and `validator.py:250-251`.
- Files are globally name-unique: `validator.py:221-223`.
- A zero-file component is unrepresentable because it would fail `COMPONENT_INVENTORY` at `validator.py:250-251` (each component needs one DLL, one import library and at least one header), which short-circuits before `UNREFERENCED_SOURCE`.
- Notice/relink evidence and shipped hash live only on `files[]`, with no multi-host or component-scoped carrier: `validator.py:219`.
- `archive_sha256` is a mandatory 64-hex string for all sources: `validator.py:182`.

## Proposed v2 Fields and Rules

Version 1 schema and validator behavior remain unchanged. Version 2 is purely declarative validation, opt-in by schema version (`schema_version: 2`). No fail-closed rule is weakened: complete external closure and fail-closed shipping validation stay protected.

We propose adding a `kind` field to components (`shared` | `embedded`).

- **Exemption:** `embedded` components are exempt from the `1 DLL + 1 import lib + >=1 header` invariant.
- **Component-Scoped Evidence:** `embedded` components carry component-scoped `notices_ref`, `replacement_ref`, and `source_evidence_ref` (since they have no files of their own).
- **Multiple Hosts:** `embedded` components support multiple host binaries via a new `host_refs` array (containing one or more explicit host shared components or owned files).
- **Unverified Property:** `static_linkage` must be listed under the `unverified` properties list, as the validator only checks declarations.

### Illustrative JSON Example

```json
{
  "schema_version": 2,
  "target": "windows-x64",
  "profile": "gpl",
  "build": {
    "id": "build-synth",
    "upstream_version": "7.1",
    "upstream_source_id": "src-ffmpeg",
    "arguments": ["--enable-shared", "--enable-gpl", "--enable-libx264"],
    "evidence_ref": "docs/evidence/build.txt",
    "distribution_license": "GPL-3.0-or-later"
  },
  "sources": [
    {
      "id": "src-ffmpeg",
      "project": "FFmpeg",
      "revision": "n7.1",
      "archive_sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "archive_ref": "docs/evidence/ffmpeg-archive.txt",
      "license": "LGPL-2.1-or-later",
      "evidence_ref": "docs/evidence/ffmpeg-src.txt"
    },
    {
      "id": "src-libx264",
      "project": "x264",
      "revision": "stable",
      "archive_sha256": "1111111111111111111111111111111111111111111111111111111111111111",
      "archive_ref": "docs/evidence/x264-archive.txt",
      "license": "GPL-3.0-or-later",
      "evidence_ref": "docs/evidence/x264-src.txt"
    }
  ],
  "required_components": ["avcodec", "libx264_embed"],
  "components": [
    {
      "id": "avcodec",
      "kind": "shared",
      "build_id": "build-synth",
      "source_id": "src-ffmpeg",
      "license": "LGPL-2.1-or-later",
      "abi": {
        "version": [61, 0, 0],
        "evidence_ref": "docs/evidence/avcodec-abi.txt"
      }
    },
    {
      "id": "libx264_embed",
      "kind": "embedded",
      "build_id": "build-synth",
      "source_id": "src-libx264",
      "license": "GPL-3.0-or-later",
      "host_refs": ["avcodec"],
      "notices_ref": "docs/evidence/x264-notices.txt",
      "replacement_ref": "docs/evidence/x264-replacement.txt",
      "source_evidence_ref": "docs/evidence/x264-source-retention.txt",
      "abi": {
        "version": [164, 0, 0],
        "evidence_ref": "docs/evidence/x264-abi.txt"
      }
    }
  ],
  "files": [
    {
      "name": "avcodec-61.dll",
      "role": "dll",
      "component": "avcodec",
      "build_id": "build-synth",
      "source_id": "src-ffmpeg",
      "license": "LGPL-2.1-or-later",
      "sha256": "2222222222222222222222222222222222222222222222222222222222222222",
      "notices_ref": "docs/evidence/avcodec-notices.txt",
      "replacement_ref": "docs/evidence/avcodec-replacement.txt"
    }
  ]
}
```

### Validation Rules (Fails Closed)
- `schema_version` must be 2 to use the `kind` field.
- An `embedded` component must have `host_refs` (one or more explicit host shared components or owned files), `notices_ref`, `replacement_ref`, and `source_evidence_ref`.
- A `shared` component must not use component-scoped evidence fields or `host_refs`.
- Missing or malformed `host_refs` fail validation.
- All sources must be referenced; an `embedded` component's source reference fulfills the `UNREFERENCED_SOURCE` check.

## Open Decisions

- **`required_components` semantic:** Should it be redefined to mean shared-only, or remain an exhaustive list of all components? **Risk:** If redefined to shared-only, the manifest author might forget to list an embedded component entirely, breaking the dependency closure without triggering an error. If we require all components to be listed, external API policies must also know about embedded components.
- **Archive hash requirement:** Should `archive_sha256` be nullable or absent for snapshot/rolling dependencies? **Risk:** A missing archive hash means we have no pinned reproducible record of the source code. Missing source-retention evidence belongs in a qualification report as a non-PASS, never a shipping PASS.
- **Array Representation:** Should there be a single `components[]` array with a `kind` discriminator, or separate `embedded_components[]` and `shared_components[]` arrays?
- **Multi-source components:** How to handle embedded components assembled from multiple source repositories (`source_ids` array vs single `source_id`)?

## Out of Scope

- Do not assume the BtbN candidate actually statically links anything. Binary-embedding verification (imports/exports/symbols) is a separate native gate outside this Python validator.
- Shipping stays NO-GO. A structurally valid v2 manifest does not authorize distribution or prove legal compliance.
