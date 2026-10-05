# AeroDirector architecture

Planning contract, not an implemented system. [Polly's rulings](proposal/POLLY_SYNTHESIS.md) override the [consolidated decisions](proposal/CLAUDE_RESPONSE.md#2-consolidated-decision-table); the [proposal](proposal/ARCHITECTURE_PROPOSAL.md) supplies unchanged detail. Runtime assumptions remain unverified until the named [spikes](ROADMAP.md) pass.

## Processes and components

```mermaid
flowchart LR
  Client["Claude Code / Codex: Windows or WSL"] -->|MCP stdio| Shim["aerodirector-mcp.exe: one per connection"]
  subgraph Host["AeroDirector.exe: medium integrity"]
    UI["Tauri 2 / WebView2: React + TypeScript"]
    Bus["Typed CommandBus + authorization"]
    Actor["ProjectActor: dedicated OS thread / SQLite"]
    Engine["Preview: verified proxies / compositor / WASAPI"]
    Surface["Native child HWND"]
    Scheduler["Jobs + resource admission"]
    MCP["MCP registry / grants / project binding"]
    UI <-->|invoke + typed Channels| Bus
    Bus --> Actor
    Actor -->|committed ArcSwap snapshots| Engine
    Engine --> Surface
    Actor -->|durable outbox| Scheduler
    MCP --> Bus
  end
  Shim <-->|authenticated named pipe| MCP
  Scheduler -->|Job Object / bounded control IPC| Frame["aerod-frameworker.exe: persistent Low IL"]
  Scheduler --> Long["aerod-worker.exe: per-job Low IL"]
  Scheduler --> FF["Pinned ffmpeg.exe / ffprobe.exe: Low IL"]
  Frame -->|generation-tagged shared-memory frames| Engine
```

The host owns project state, writes and output publication. Originals, LRFs, music and all user-supplied media decode in workers; only verified app-generated proxies decode in-process. Low integrity provides no-write-up and CPU crash containment, not network/read isolation. GPU resets can affect the whole process tree. GPU availability at Low IL is unresolved **SP-10**; its disclosed medium-IL GPU fallback uses handle-only inputs. See [security](SECURITY.md).

Long export/proxy/hash/waveform/telemetry jobs have their own process. The frame worker batches probe/contact-sheet/thumbnail requests and services original playback and paused stills; recycle after 500 requests or 2 GiB RSS. Inference gets a persistent worker when Phase 2 L3 ships. There is no MVP headless provider runner or WSL supervisor.

## Seven-crate Rust workspace

```text
Cargo.toml / rust-toolchain.toml
crates/
  aero-core       pure: IDs, flicks/rational time, model, Commands/Ops,
                  footprints, diff, validation, schemas, pure migrations
  aero-dji        pure: SRT/djmd extractors, claims/provenance, LRF matching
  aero-media      FFmpeg FFI, probe, identity/cache index, jobs, worker protocol
  aero-engine     render plans, selected compositor, color, audio, preview
  aero-platform   Win32 process/Job/IL, OutputCapability, pipes, credentials,
                  ExecEnv, PathMapper, launch helpers
  aero-mcp        one tool registry and rmcp adapter (V1 onward)
apps/desktop/     Tauri host + React/TS UI; actor/store and service composition
tools/spikes/     disposable experiments; never imported by product crates
tools/fixtures/   synthetic fixture tooling
third_party/      pinned FFmpeg artifacts, sources/build manifest, notices
scripts/          typed Windows build entry point (win.ps1)
```

Worker and shim executables are binary targets within these packages, not additional workspace crates. This placement of actor/store and binary targets is a documentation-level layout choice consistent with C22's seven-crate budget.

Dependency rules: `aero-core` and `aero-dji` have no IO, Win32, GPU or FFmpeg dependencies and test on Linux. IO packages depend on pure types; pure packages never depend back. `aero-engine` uses media interfaces and platform adapters; `aero-mcp` consumes core schemas and injected services, never the desktop/UI package. Desktop composes everything; no lower crate imports it. Keep the graph acyclic. FFmpeg unsafe/ABI access stays in `aero-media`; Win32 unsafe access stays in `aero-platform` or its explicit engine adapter boundary. Split more crates only after measuring compile time/dependency weight. No production import from spikes.

## Commands, actor and events

UI, MCP and tests send typed Commands; only compilation produces invertible Ops. The single-writer actor owns the SQLite connection on a dedicated OS thread, fed by a bounded 256-message channel; saturation returns `BUSY`. It is never a Tokio task. Desktop persistence composes the pure core with SQLite; there is no second edit implementation in TypeScript.

Each transaction writes editable head, Ops/inverses, receipt and required job outbox atomically under WAL/FULL. Publish the immutable snapshot through ArcSwap and broadcast patches only after commit. Preview reads snapshots without blocking the writer. Registry changes are audited; derived readiness/jobs do not advance editable revisions. See [project format](PROJECT_FORMAT.md).

| Interface | Contract |
|---|---|
| Tauri `invoke` | Typed Commands/queries per user action; Rust-generated TS schemas via specta/tauri-specta. |
| Tauri Channels | `RevisionCommitted` with `{base_rev,new_rev,upserts,deletes}`, `DraftStatusChanged`, `MediaStatusChanged`, `JobProgress/JobFinished`, `AgentActivity`, `CapabilitiesUpdated`, `PreviewState`. Coalesce progress to 10 Hz and playhead to 30 Hz. |
| Preview control | Direct seek/play/pause/rate/source/viewport commands bypass the actor; generations discard stale decode, upload and present work. |
| `aero://` | Binary images/filmstrips/peaks; avoid base64 bulk UI IPC. MCP resource reads still pass consent and budgets. |
| Worker IPC | Bounded versioned JSONL control plus inherited handles/shared-memory frame transport; no raw pointers or unbounded queues. |
| MCP | Stdio shim → authenticated per-instance named pipe, one rmcp session per connection; static generated catalog and catalog-hash compatibility check. |

Subscribe atomically, fetch snapshot at revision R, then consume applicable patches; any revision gap forces snapshot resync. Strict CSP, local content and scoped Tauri capabilities expose no shell/fs plugins to JS. The UI mirrors entities and shows drag ghosts; it submits the actual edit on release.

## Native preview child window

The preview HWND is a child of Tauri's top-level window, a sibling above the WebView2 host; both use `WS_CLIPSIBLINGS`. UI thread creates/owns it; the render thread drives its swapchain. The HWND never sets focus and returns `MA_NOACTIVATE`. Forward mouse gestures as semantic normalized-coordinate events, then call WebView2 `MoveFocus(PROGRAMMATIC)` so Space/J/K/L reach the DOM; retain mouse capture only through a drag.

DOM CSS bounds become physical pixels through `devicePixelRatio` (already includes WebView zoom) plus controller client bounds. Carry geometry generations, hide zero-sized bounds, and re-query after DPI/monitor changes. For any modal or overlapping menu: pause, capture the current frame, hide HWND, acknowledge its image URL, show DOM image/dialog; restore geometry/window/focus on close. Recreate swapchain on restore/resume and compositor after device loss.

**SP-04** gates geometry, focus, mixed DPI/zoom, menus/dialogs and lifecycle. Failure selects a separate owned monitor window with owner UX approval. Transparent layering is only a separately timeboxed experiment. **SP-03**, not shell choice, selects the compositor.

## Environment and development

`ExecEnv = NativeWindows | Wsl {distro,user}` is selected before executable/auth discovery. Store executable identity/version per environment. Assisted launch opens an interactive agent session in an app-owned working directory; it does not orchestrate subscription inference. This avoids project-local hooks, not global CLI hooks.

`PathMapper` alone crosses OS boundaries: Windows drive paths ↔ distro automount roots (read `/etc/wsl.conf`, do not assume `/mnt`); `\\wsl.localhost\<distro>` / `\\wsl$` ↔ that distro's native paths; use `wslpath` in the selected distro when needed. Ambiguous/unreachable mappings fail. Editor media paths remain Windows-native. No guessed cross-distro translation.

Launch using executable + argv + explicit cwd/environment, never shell-concatenated strings. Native managed children: create suspended, assign kill-on-close Job Object, restrict inherited handles, resume, drain bounded stdout/stderr concurrently. Decode UTF-8 incrementally; WSL management output may need UTF-16LE. WSL Mode A launches the installed Windows shim via interop. If interop fails, offer an opt-in HTTP alternative only after mirrored-network reachability is proven (**SP-11**); NAT localhost is not assumed. No WSL kill-tree supervision is promised for externally owned Mode A sessions.

**Ruling 4:** move the development repo to `C:\dev\aerodirector` outside Nextcloud **before SP-01/first code**, unless the owner vetoes. Planning docs may remain here until then. Windows-native MSVC Rust, Windows SDK/build tools, Node/pnpm, LLVM, NSIS and the coherent FFmpeg dev artifact are authoritative. WSL agents edit via `/mnt/c/dev/aerodirector` and run only pure `aero-core`/`aero-dji` checks, using an ext4 Linux target directory. Never share OS-specific `target/` or `node_modules`.

The future `scripts/win.ps1` accepts typed build/test/dev/bundle parameters from Windows or WSL; it is not an arbitrary shell-string runner. GPU/Win32/integration/packaging acceptance runs natively on Windows. Linux cross-compilation is not the release path. [Bridge research](research/codex-bridge-wsl.md#9-windows-rust-process-management-design) records the environment constraints.

## Packaging and later updates

NSIS per-user installer; WebView2 Evergreen bootstrap with a minimum runtime and an offline-installer variant. **SP-01** exercises install/upgrade/uninstall, missing/old WebView2, non-ASCII paths and no developer PATH. MSI is deferred.

Ship host, workers, MCP shim and pinned FFmpeg EXEs/DLLs, fonts and third-party notices; no MVP WSL supervisor. FFmpeg headers/import libs/DLLs/EXEs come from one build with per-file SHA-256 and source/build/license records. Place DLLs **beside AeroDirector.exe**, permit LGPL replacement, check libav runtime versions against the manifest at startup and constrain later loads to application directory + System32. Spawn sidecars by absolute installed path. Native FFmpeg HEVC decode does not rely on the HEVC Video Extension; MF HEVC encode routes still need testing (**SP-02**).

Prepare Tauri's signing hook for a cloud signer with stable non-DJI publisher identity, SHA-256 and RFC 3161 timestamps; verify signatures in release CI. Unsigned spikes are allowed; signing is a public-release gate. License remains owner Q1, with an LGPL-compatible default under audited conditions. A signed-manifest Tauri updater is Phase 3+, disabled for Labs by default; it must respect project migration backups and replacement rights. No MVP auto-update commitment.
