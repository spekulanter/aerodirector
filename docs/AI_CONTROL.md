# AI control: MCP server and in-app AI Director

Two ways for an AI to make and edit the film of the open project: write to it in the panel
"Režisér", or let Claude Code or Codex in their own window control the app. Both use the same tools
in `crates/aero-mcp`, which run on the same `aero-api` session the editor uses.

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
| `guide` | Short guides: directing, editing, templates, music, sounds, checking |
| `get_project` | Videos, film clip by clip, titles, colours, music, `revision` |
| `look_at_footage` | A sheet with one picture per shot; with `shots`, several pictures of each |
| `note_shots` | Rating, role and subject per shot, kept in the project |
| `make_film` | The whole film: shots, template, length, title, music, cuts on the beat |
| `set_intro` | A ready-made opening or closing with a drone and its own sound around the film, one the person added, or none |
| `look_at_film` | Pictures of the film exactly as it will be exported |
| `check_film` | Measures the film and says what was expected and what was found |
| `edit_film` | Every edit the Studio has, many steps at once; `dry_run` tries them |
| `undo`, `redo`, `protect_clips` | |
| `list_music`, `compose_music` | The person's tracks with tempo and high point; a simple synthesiser |
| `make_music` | New music written by GPT for this film (length, high point, mood); in the background |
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

## Sounds of the edit

Whooshes, risers and hits are made by the app itself, so they need no AI and cost nothing. An
accent belongs to a cut, not to a time: it moves when the film changes and goes when its clip goes.
`make_film` places them when the template asks for them (`accents`: none, style or full), `edit_film`
has the steps `accent`, `breath` and `music_muffle`.

## Who does what

The window "Kto čo robí" gives each job to one model:

| Job | Who can do it | At first |
|---|---|---|
| Directing | GPT (through Codex), Claude (through Claude Code), an own model | GPT, or Claude when only Claude is signed in |
| Music | GPT, the built-in synthesiser | GPT when it is signed in |
| Checking the film | nobody, GPT, Claude | nobody |

One model directs. Two directors would overwrite each other's edits and cost twice as much, so the
second one makes the music or looks at the finished film and advises; the adviser gets only the
tools that read.

Music comes from Codex's own Sound skill. It saves its file through `node_repl`, a helper
Codex brings along, so that one stays on while it makes music.

GPT and Claude are started as the programs already installed on the computer, with the sign-in kept
by those programs. The app never reads it. Each request gets its own short-lived tool server on this
computer, all other tools of the program are switched off, and it works in an empty folder. Models
and thinking levels are read from the program, nothing is listed in the app.

Every tool schema has to stay plain: Codex silently leaves out a tool whose schema has a list of
fixed shape (`items` as a list). A test in `crates/aero-mcp/src/server.rs` guards that.

## Own model

An OpenAI-compatible endpoint (OpenAI, OpenRouter, a local server), a
model name and an optional API key. The key is kept in the app's config folder
(`%APPDATA%\studio.aerodirector.desktop\ai.json`) and is never sent back to the UI.

Choose "Vlastný model" for directing. Sending a request sends your text, the tool list and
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
- **Codex through the panel "Režisér" of the app** (2026-12-28): "shorten the film to 12 seconds,
  calmer start, a title" ended with a film of 11.98 s, the new title, and the person's own titles
  untouched.
- **Not tried yet:** Claude Code in any way (it was not signed in), and Codex through `--mcp`.
