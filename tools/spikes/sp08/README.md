# SP-08 read-only DJI inspector

This disposable IO harness reads MP4 headers, one bounded `moov` payload and
legacy `text` samples. It never writes a source, launches a process, reads
siblings, or copies video data. `mdat` video/thumbnail bytes are skipped.
Product crates never depend on this tool; its standalone Cargo workspace keeps
IO out of `aero-dji` and preserves the seven-product-crate layout.

From the repository root (WSL pure-logic lane):

```bash
export CARGO_TARGET_DIR="$HOME/.cache/aerodirector/target-sp08"
cargo run --manifest-path tools/spikes/sp08/Cargo.toml -- /path/to/source.MP4
```

JSON contains model/color claims, file-level attitude claims, track/sample
counts and timed camera/height/speed claims. Coordinates are omitted by default;
`--include-location` emits the typed GPS/home coordinates for local inspection.
Serials, comments, paths, unknown payloads and raw subtitle strings never enter
JSON. Do not commit real-file outputs, including outputs with locations omitted.
Redirection, if needed, must target a private location outside source folders
and Nextcloud. Committed fixtures are synthetic only.

Limits are 16 MiB of `moov`, 16 MiB of text samples, 100,000 metadata samples,
100,000 claims and 4,096 boxes per sibling list. Sample offsets must lie within
an `mdat` payload. The pure parser handles unfragmented `stco`/`co64`, `stsc`,
`stsz`, `stts`, one sample description and identity edit lists. Fragmentation,
nonidentity edits and metadata composition offsets are rejected. This is a
spike reader, not a replacement for the planned libav probe adapter.

`--summary` instead prints one resolved `MediaSummary` (model, resolution, exact
fps, codec, bit depth, color profile, duration, bit rate, creation time and
telemetry counts, each with confidence and provenance). It never contains
coordinates and rejects `--include-location`. The inspector launches no process,
so ffprobe JSON is produced beforehand by the operator and passed in with
`--ffprobe-json FILE` (at most 16 MiB; without it the probe-only fields stay
unknown):

```bash
ffprobe -v error -show_format -show_streams -of json SOURCE.MP4 > PRIVATE/probe.json
sp08-dji-inspect SOURCE.MP4 --summary --ffprobe-json PRIVATE/probe.json > PRIVATE/summary.json
```

Summaries of real files still contain a creation timestamp and the ffprobe JSON
contains location and serial tags: both belong in a private folder outside the
repository and any sync folder, never in git.

Validation:

```bash
cargo fmt --manifest-path tools/spikes/sp08/Cargo.toml --check
cargo clippy --manifest-path tools/spikes/sp08/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path tools/spikes/sp08/Cargo.toml
```

See [the evidence report](../../../docs/spikes/SP-08-dji-mini3.md).
