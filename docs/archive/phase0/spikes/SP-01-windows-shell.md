# SP-01 slice 1 — Windows shell and installer

Date: 2026-10-05. Worktree: `C:\dev\aerodirector-wt\sp-01-windows-shell`,
branch `spike/sp-01-windows-shell`, stacked on SP-09 `a70c316`.
Design guidance read from main `9d0c490` (read-only), including ADRs 0001,
0024, 0025 and 0043. This proves only the shell/installer slice, not full SP-01.
`crates/aero-core` is unchanged.

## Implementation

- Extended the existing Cargo workspace with `apps/desktop` (`aerodirector`).
  Default workspace members remain the pure core. Windows MSVC is authoritative;
  Linux checks explicitly exclude the desktop and its WebKitGTK prerequisites.
- Tauri 2, React/TypeScript/Vite, dark local UI. Window title is
  `AeroDirector — AI Drone Video Studio`. Version comes from the native host.
  `shell_info` calls `aero_core::time::SeqTime::from_flicks` and displays its
  result. It returns a Rust-derived Specta type through tauri-specta generated
  TypeScript. The Windows test checks that checked-in bindings match generation.
- Only local window `main` has `allow-shell-info`; `AppManifest::commands`
  applies ACL checks to the custom command. No core default grants, remote
  capabilities, shell or filesystem plugins, global Tauri JS API or updater.
  Production CSP denies external content, frames, forms, objects and arbitrary
  connections; Tauri injects hashes for its own initialization scripts.
  Development CSP additionally permits localhost Vite/HMR and injected styles.
- Typed PowerShell entry point: `-Task build|test|dev|bundle`,
  `-Profile debug|release`; separate `-GenerateBindings` parameter set.
  `-Offline` and numeric `-BundleVersion` are bundle-only options. All
  executable invocations use fixed executables and argument arrays. No command
  string parameter or evaluation. Version override uses a temporary JSON file,
  never a tracked Cargo/config version edit.
- Windows Cargo output: `<worktree>\target-windows`. Windows pnpm alone owns
  `apps/desktop/ui/node_modules` and its Windows store; do not run WSL pnpm
  against that directory. WSL Rust output below is on ext4 under `/tmp`.
  Script resolves Windows Cargo, node and pnpm from their Windows install paths.
  `.taurignore` leaves frontend watching to Vite and ignores generated schemas.
- NSIS `currentUser`, Unicode, x64, `RequestExecutionLevel user` in the generated
  installer. WebView2 default `downloadBootstrapper`, silent, minimum
  `110.0.1531.0` (the documented custom URI baseline, not a validated codec floor).
  `tauri.offline.conf.json` selects `offlineInstaller` via `-Offline`.
- App Apache licence and third-party notices/source links are installed beside
  the EXE. Original procedural geometric icon; no DJI assets.
- **TODO(SP-02)** in native startup: coherent LGPL FFmpeg manifest/hash/ABI
  validation and constrained application-directory/System32 DLL loading.
  No FFmpeg DLL or EXE is shipped or loaded in this slice.

## Reproducible WSL → Windows commands

Run in this worktree. Translate each entry-point path once, then reuse it;
PowerShell derives all remaining paths natively from its script location.
This build bridge is not runtime media `PathMapper` implementation.

```bash
cd /mnt/c/dev/aerodirector-wt/sp-01-windows-shell
win_script=$(wslpath -w "$PWD/scripts/win.ps1")
verify_script=$(wslpath -w "$PWD/tools/spikes/sp01/verify-user.ps1")

# Bindings regeneration is explicit; normal tests only compare.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -GenerateBindings
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -Task test
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -Task bundle -Profile release
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -Task bundle -Profile release -BundleVersion 0.1.1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$verify_script" \
  -Installer 'C:\dev\aerodirector-wt\sp-01-windows-shell\target-windows\release\bundle\nsis\AeroDirector_0.1.0_x64-setup.exe' \
  -UpgradeInstaller 'C:\dev\aerodirector-wt\sp-01-windows-shell\target-windows\release\bundle\nsis\AeroDirector_0.1.1_x64-setup.exe'

CARGO_TARGET_DIR=/tmp/aerodirector-sp01-target cargo fmt --all --check
CARGO_TARGET_DIR=/tmp/aerodirector-sp01-target cargo clippy --workspace --exclude aerodirector --all-targets --locked -- -D warnings

# Other typed tasks:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -Task build -Profile debug
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -Task dev
# Config exists, but offline runtime installation remains UNVERIFIED:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" -Task bundle -Profile release -Offline
```

For initial dependency resolution only, Windows `pnpm install` ran in
`C:\dev\aerodirector-wt\sp-01-windows-shell\apps\desktop\ui`; subsequent
entry-point runs use `pnpm install --frozen-lockfile`.

## Gates and host evidence

Host: Windows 11 Pro `10.0.26300`, x64. Existing WebView2 runtime
`154.0.4258.53`. Rust/Cargo `1.99.0`, MSVC; Node `24.18.0`, pnpm `12.9.1`.
CLI/API/native Tauri `2.12.1`, tauri-build/macros `2.7.1`, tauri-utils `2.10.1`.
Specta `2.0.0-rc.22`, tauri-specta `2.0.0-rc.21`, specta-typescript `0.0.9`
are deliberately pinned together from the published compatible release.
Installed NSIS is `3.12`; Tauri bundler actually used its checksum-verified
`3.11` cache and `nsis_tauri_utils-v0.5.3` plugin.

| Gate / exact native command | File set | Result |
|---|---|---|
| `cargo fmt --all --check` (WSL, ext4 target as above) | core + desktop Rust | PASS |
| `cargo clippy --workspace --exclude aerodirector --all-targets --locked -- -D warnings` (WSL) | core library + all core tests | PASS; desktop excluded because this is a Windows host |
| `scripts/win.ps1 -Task test` → `cargo test --workspace --all-targets --locked` | core library, `tests/commands.rs`, `tests/edit_props.rs`, `tests/time_props.rs`, desktop `src/main.rs` | PASS: 41 core test functions/cases (11 + 19 + 4 + 7), plus 1 generated-binding test. Property-test iterations are not extra collected tests. |
| Same task → `cargo clippy --workspace --all-targets --locked -- -D warnings` | core + desktop, all targets on Windows | PASS |
| Same task → `pnpm typecheck` (`tsc --noEmit`) | UI `src`, including generated bindings | PASS |
| Same task → `pnpm lint` (`eslint . --max-warnings 0`) | authored UI TS/TSX, Vite + ESLint config; generated bindings excluded from ESLint | PASS |
| `scripts/win.ps1 -Task bundle -Profile release` | Windows host + UI + licence resources + NSIS | PASS |
| `scripts/win.ps1 -Task bundle -Profile release -BundleVersion 0.1.1` | same, version overlay fixture | PASS; 102.13 s |
| `tools/spikes/sp01/verify-user.ps1 -Installer <0.1.0 exe> -UpgradeInstaller <0.1.1 exe>` | installed EXE, WebView UI/IPC, installer/uninstaller/registration/shortcuts | PASS; both paths, both versions; limited token |

`scripts/win.ps1 -Task dev` was also smoke-tested: the debug window opened
with the exact title and invoked `shell_info` successfully (`UI_READY` marker).
Closing it ended the CLI and Vite listener.

Final native test entry-point run after resource/config changes: **36.41 s**;
all 42 collected test cases (41 core + 1 desktop), UI gates and native Clippy
passed again.

First successful native test entry-point run: **173.96 s**, including UI,
41 core tests and bindings test, and first native Clippy compilation.
First release Rust build: **287 s**; whole bundle entry point **297.74 s**
(includes UI checks/build and initial NSIS tool download). Final resource-bearing
0.1.0 bundle rebuilt in **100.93 s** with cached dependencies. Timings are
single observed runs on this development machine, not benchmark percentiles.

## Installer verification

`verify.ps1` refuses an existing AeroDirector installation and elevated tokens.
`verify-user.ps1` uses it directly from an ordinary session; when interop is
already elevated, it creates a temporary interactive Task Scheduler task with
`RunLevel Limited`, waits for its exit, and removes that task. The verifier
checks that its actual token is non-elevated. It modifies only uniquely named
per-user spike install directories, the app's registration/shortcuts and app
user data. Failed installations remain for diagnosis instead of recursive
cleanup. See `target-windows/sp01-verify.log` and
`target-windows/sp01-verification.json` (generated, ignored).

Each ordinary/Unicode path is silently installed with `/S /D=<path>` (NSIS
requires the final `/D` value unquoted), launched, upgraded to 0.1.1, launched
again and silently uninstalled. Launch uses only
`C:\WINDOWS\System32;C:\WINDOWS;C:\WINDOWS\System32\Wbem` on PATH,
with Cargo/Rust/Node-specific environment variables removed. The process must
stay alive, have the exact title, and write `UI_READY version=... core=...`
from its read-only command invoked by React. This marker verifies UI-to-native
IPC, not just process creation. Startup timing includes process creation,
WebView load, React mount, IPC and a 50 ms polling interval.

Verified at `2026-10-05T17:49:46.4666498Z`, actual token `elevated=false`.

| Path suffix | 0.1.0 first process launch | 0.1.1 after upgrade | Uninstall |
|---|---|---|---|
| `plain` | 3853 ms | 731 ms | PASS: no installed files, HKCU registration or shortcuts |
| `čšžá 日本` | 596 ms | 597 ms | PASS: no installed files, HKCU registration or shortcuts |

Both paths were beneath `%LOCALAPPDATA%\AeroDirector-SP01-f457570e070642b0ab5b22bcd376e197`.
The complete unique install root was removed after both uninstallations.
All four launches found the exact window title, a live process and the expected
version/core marker. Registry version changed from 0.1.0 to 0.1.1 at the same
install path on each upgrade.

The first observed process-cold launch was **3853 ms**, including creation of
WebView2 user data. The subsequent three launches reused WebView2 user data/OS
caches; no cache flushing or clean-boot timing is claimed. These are four
observations, not latency percentiles.

| Installer | Bytes | MiB | SHA-256 |
|---|---|---|---|
| `AeroDirector_0.1.0_x64-setup.exe` | 1981324 | 1.890 | `BD80FD260C6F30CEE76214DB4E88ABE896FC9B120280AED30750BFA2A589FD4D` |
| `AeroDirector_0.1.1_x64-setup.exe` | 1982757 | 1.891 | `3209699878C632C7C789603FC04867027C51FC5A2CBA01236262ACF6A4223884` |


Uninstaller intentionally preserves user data under
`%LOCALAPPDATA%\studio.aerodirector.desktop`: bounded `logs/startup.log` and
WebView2 browser data/cache in `EBWebView` (both observed after uninstall). These are outside the installed app directory.
There is no project or media data in this shell. Windows Prefetch, registry
history and temporary OS/NSIS execution traces are not application install
files; this check does not claim a forensic whole-disk erase.

## Explicitly UNVERIFIED / deferred

- Clean Windows 11 VM; this host already has development tools/runtimes installed.
- Missing WebView2 bootstrap/download and old WebView2 minimum-version update.
- Offline WebView2 installer build/install (configuration supplied only).
- Public-release signing/cloud signer and signature validation; spike is unsigned.
- WebView2 codec/WebGPU matrix and native preview: later SP-01/SP-04 work.
- FFmpeg loading/ABI and replacement rights: out of scope until SP-02 artifact.

## Dependency licences and syntax verification

[Full inventory](SP-01-dependencies.md): every added Rust lockfile package
(Windows-selected and other platforms separately) and every installed npm
package, with exact versions and declared licences. MIT/Apache-2.0 alternatives
are selected where available. MPL-2.0 covered source remains MPL with source
links in bundled notices; the AeroDirector source remains Apache-2.0. No GPL,
AGPL or non-commercial package is selected. No dependency source is modified.

Verified the installed `pnpm exec tauri --version`, `tauri build --help`, and
CLI `config.schema.json`, plus published crate source for `AppManifest` and
Specta generation; native build validates the actual configuration. References:
[Tauri CLI](https://v2.tauri.app/reference/cli/),
[capabilities and custom-command manifest](https://v2.tauri.app/security/capabilities/),
[Windows/WebView2 packaging](https://v2.tauri.app/distribute/windows-installer/),
[configuration](https://v2.tauri.app/reference/config/),
[pinned tauri-specta manifest](https://github.com/specta-rs/tauri-specta/blob/v2.0.0-rc.21/Cargo.toml).
