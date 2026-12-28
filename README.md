# AeroDirector

A Windows app that turns the videos of a drone flight into one short film, cut to music.
The interface is in Slovak.

![Quick cut with a finished film](docs/pictures/quick-cut.png)

- **Quick cut:** drop in the videos, pick a style and a length, and get a finished film that you can still change.
- **Studio:** a full timeline with transitions, speed ramps, titles, moving graphics that stay on their place in the
  shot, colours, music and sounds.
- **AI director:** write what you want, and GPT or Claude does it with the same tools the Studio has. It uses your own
  Codex or Claude Code sign-in. It also works without any AI.

Your videos are never changed, moved or uploaded. An AI gets small pictures only, never a whole video, a path or a
position.

## Install

1. Download `AeroDirector-…-setup.exe` from the [latest release](https://github.com/spekulanter/aerodirector/releases/latest).
2. Run it. The installer is not signed, so Windows warns about it: choose **More info**, then **Run anyway**. You can
   compare the file with the `.sha256` file next to it.
3. Start **AeroDirector** from the Start menu. If FFmpeg is missing, the app offers to install it.

It needs Windows 11 or 10 (64-bit). An NVIDIA card makes the export faster but is not required. New versions are offered
in the app, which downloads and installs them by itself. Pre-releases are never offered.

Tried with footage from DJI Mini 3 and Fimi drones; other MP4 and MOV videos work too.

## Build it yourself

You need Rust (the version in `rust-toolchain.toml`), Node.js 24, FFmpeg on PATH and the Visual Studio C++ build tools.

```powershell
cd apps/desktop/ui
npx pnpm@12.9.1 install --frozen-lockfile
cd ..
node ui/node_modules/@tauri-apps/cli/tauri.js build --bundles nsis
```

The installer is then in `target/release/bundle/nsis`.

**A new version:** raise `version` in `apps/desktop/Cargo.toml`, add a section to [`CHANGELOG.md`](CHANGELOG.md), commit
and push a tag such as `v0.3.0`. [`release.yml`](.github/workflows/release.yml) runs all checks, builds and tries the
installer and publishes the release. Installed copies then offer it.

## How it is made

| Part | What |
| --- | --- |
| `crates/aero-core`, `aero-api` | The film and its edits, exact time, undo. Only `aero-api` changes a project. |
| `crates/aero-analysis`, `aero-planner` | Finds shots and camera moves, makes a film from them |
| `crates/aero-render` | The export: FFmpeg, colours, effects, titles, graphics |
| `crates/aero-music` | Beats of a track, and a simple composer |
| `crates/aero-mcp`, `aero-ai` | Tools for AI over MCP, and the director inside the app |
| `apps/desktop` | The Tauri app and its React interface |

More: [AI control](docs/AI_CONTROL.md), [roadmap](docs/ROADMAP.md), [architecture](docs/PLAN.md),
[rules for coding agents](AGENTS.md).

## Licence

Apache-2.0, see [LICENSE](LICENSE). The software and fonts inside are listed in
[THIRD_PARTY_NOTICES.txt](apps/desktop/THIRD_PARTY_NOTICES.txt). FFmpeg is a separate program and not part of the
download.

AeroDirector is independent and not affiliated with or endorsed by SZ DJI Technology Co., Ltd.
