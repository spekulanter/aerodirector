# AI control: MCP server and in-app AI Director

Two ways for an AI to make and edit the film of the open project. Both use the same tools in
`crates/aero-mcp`, which run on the same `aero-api` session the editor uses.

The order an AI works in: look at the footage, note what is good, make the film, look at it, check
it, change what is wrong. The server's own instructions and the `guide` tool say how.

## Rules the AI always gets

- **Protection.** Clips the person made or protected, and pinned ranges, are never changed. The AI
  can add protection but cannot remove it.
- **Small pictures, no videos.** The AI gets JPEG sheets of a few hundred kB, never a video, a full
  path or a position. File names are visible.
- **All or nothing.** A film or a list of edits is one undo step. When one step of a list fails,
  nothing changes and the answer names the step.
- **Revision checks.** An edit may carry the revision it was planned on; a stale one is refused.
- **No shell, no FFmpeg arguments.** Exports go to `exports/` next to the project under a new name
  and never overwrite.

## Tools

| Tool | What it does |
|---|---|
| `guide` | Short guides: directing, editing, templates, music |
| `get_project` | Videos, film clip by clip, titles, colours, music, `revision` |
| `look_at_footage` | A sheet with one picture per shot; with `shots`, several pictures of each |
| `note_shots` | Rating, role and subject per shot, kept in the project |
| `make_film` | The whole film: shots, template, length, title, music, cuts on the beat |
| `look_at_film` | Pictures of the film exactly as it will be exported |
| `check_film` | Measures the film and says what was expected and what was found |
| `edit_film` | Every edit the Studio has, many steps at once; `dry_run` tries them |
| `undo`, `redo`, `protect_clips` | |
| `list_music`, `compose_music` | The person's tracks with tempo and high point; a simple synthesiser |
| `save_template` | Keeps a template the AI wrote, after the app checked it |
| `export_film`, `wait` | Exports in the background |

A tool that needs longer than about 40 seconds answers that it is still working and is called again.

## External clients (MCP server)

Off by default. Enable it in Settings, "AI control (MCP)". Then connect once; the program finds the
running app itself, starts it when it is closed, and nobody copies a token:

```bash
claude mcp add aerodirector -- "<folder of the app>/aerodirector.exe" --mcp
codex mcp add aerodirector -- "<folder of the app>/aerodirector.exe" --mcp
```

`--mcp` passes messages on to the server at `http://127.0.0.1:37411/mcp`, which listens on this
computer only and needs the token shown in Settings. Clients that speak HTTP can use that address
directly. Requests with a browser `Origin` or a foreign `Host` header are refused.

## Music

The library is the music folder of the app (Settings, "Open music folder"): mp3, wav, m4a, flac, ogg
and aac. The app finds the beats, bars and the high point of every track, and `make_film` puts the
strongest shot there. The AI chooses tracks by file name, never by path.

## In-app AI Director

Settings, "AI Director": an OpenAI-compatible endpoint (OpenAI, OpenRouter, a local server), a
model name and an optional API key. The key is kept in the app's config folder
(`%APPDATA%\studio.aerodirector.desktop\ai.json`) and is never sent back to the UI.

In the Studio, "AI Director" opens a request box. Pressing Send sends your text, the tool list and
the clip list (file names and frames) to the endpoint; nothing is sent otherwise. It also gets
small pictures of the footage and the film when it looks at them (a model that cannot see gets the
text only). A request may take up to 40 rounds of tool calls. "Undo these edits" reverts everything
the request changed.

## Tried with real AI programs

- **Codex** (2026-12-28), one sentence, real footage, through the test host
  (`crates/aero-mcp/examples/headless.rs`): read the guides, looked, noted, made the film, looked at
  it and passed `check_film`.
- **`aerodirector --mcp` against the running app** (2026-12-28), with a small test client on Windows:
  reading, looking, editing, undo, checking and a 720p export work. A closed app is opened and
  answers within a few seconds.
- **Not tried yet:** Claude Code on its own, and Codex or Claude Code through `--mcp`.
