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
- **The sound of the film, for a model that hears.** In the panel, a model whose program says that it
  takes audio also gets the mixed sound of the film with every request. Nothing in the app names such
  a model: when a new one can hear, it is used.
- **All or nothing.** A film or a list of edits is one undo step. When one step of a list fails,
  nothing changes and the answer names the step.
- **Revision checks.** An edit may carry the revision it was planned on; a stale one is refused.
- **No shell, no FFmpeg arguments.** Exports go to `exports/` next to the project under a new name
  and never overwrite.

## Models and the second look

- The lists of models, their efforts and what they can take come from the person's own Codex and
  Claude Code each time the app asks. "Bežný model" is the program's own choice, so a new model is
  used without an update of the app. A chosen model that is not offered anymore gives way to it.
- Codex may be on the computer twice, as a command and inside its app. An older one does not know
  the newest models, so the app asks both for their version and takes the newer.
- After `make_film` in the panel the director looks at the film once more with the eyes of a
  stranger and mends it (`second_look` in `apps/desktop/src/crew.rs`). When somebody is chosen under
  "Kontrola", that one watches first and the director works with the opinion. It can be switched off.
- One model is enough. `makers` in `crew.rs` says who makes music and sounds here and now: without
  GPT and without ElevenLabs the built-in composer does the music, `make_music` and `make_sounds`
  refuse with what to use instead, and the interface does not offer them.

## The person's taste

The app learns how the person likes their films (`crates/aero-studio/src/taste.rs`) and tells every
AI through `guide {"topic":"taste"}`:

- **From films they finished elsewhere**, chosen in the settings under "Môj štýl". The file is only
  read (`crates/aero-analysis/src/finished.rs`): where the shots begin, whether they are cut,
  blended, go through black or are joined by a quick zoom, how the camera moves, black bars and
  fades, and with the beats of the music how many cuts fall on one.
- **From what they change.** The film as the program or an AI left it is kept in the project
  (`taste` in the interface state). Before the next change by the program and at every export it is
  compared with the film as it is: what went away, what came, what was kept. It counts only after
  three times, and when they took it out more often than they kept it.
- Of this come sentences the person can read and switch off one by one, the template `moj-styl`
  that repeats the runs of shot lengths of their films, and rules for all other templates: what they
  take out is left out. A template an AI writes for one film is not touched.
- An AI gets the sentences, the person's own words, lengths and moves of up to four films called
  "film 1" and so on, and one sheet of small pictures of the first, unless that is switched off.
  The
  sheet says nothing about where or when. Names of files stay in `taste/taste.json` on the computer.
- What the person asks for now always comes first.

## Tools

| Tool | What it does |
|---|---|
| `guide` | Short guides: directing, taste (see below), editing, graphics, templates, music, sounds, checking, app (where things are on the screen, made of the same file as the helper) |
| `get_project` | Videos, film clip by clip, titles, colours, music, `revision` |
| `look_at_footage` | A sheet with one picture per shot; with `shots`, several pictures of each |
| `note_shots` | Rating, role and subject per shot, kept in the project |
| `make_film` | The whole film: shots, template, length, title, music, cuts on the beat |
| `set_intro` | A ready-made opening or closing with a drone and its own sound around the film, one the person added, or none |
| `look_at_film` | Pictures of the film exactly as it will be exported; `grid` draws numbered lines over them for placing graphics |
| `check_film` | Measures the film and says what was expected and what was found |
| `edit_film` | Every edit the Studio has, many steps at once; `dry_run` tries them |
| `undo`, `redo`, `protect_clips` | |
| `list_music`, `compose_music` | The person's tracks with tempo and high point; a score for the app's own instruments |
| `make_music` | New music written by GPT or ElevenLabs for this film (length, high point, `genre`, mood); in the background |
| `save_template` | Keeps a template the AI wrote, after the app checked it |
| `export_film`, `wait` | Exports in the background |
| `save_picture` | One moment of the film as a picture beside the exports |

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

A track that is made new has a `genre`: thirty-eight kinds that suit drone footage, in
`crates/aero-planner/genres.json`. Each has a tempo, moods, a description for the composer and the
film styles that go with it, so the window for new music, the quick cut and `make_music` all say the
same.

What keeps music from repeating itself is in `crates/aero-studio/src/inspire.rs`: when nobody named a
kind, the composer gets five that suit the film and were not made lately, and five surprises from
`crates/aero-planner/ideas.json` (a lead, a rhythm, a sound, a form, a harmony). Both are remembered
with the track. Four of the five suit what the film is about, the fifth may surprise:
`aero_planner::themes_of` reads from the words of the shot notes (Slovak, Czech, English) whether it is
nature, country, city, action, travel or family. What a film shows comes from `story.rs`: its shots in words with times to a tenth of
a second, its cuts, and one sheet of small pictures for a composer that sees. The tempo is chosen so
that its beats fall on the cuts (`aero_music::tempo_for`).

## Moving graphics

Nineteen kinds, from a label or a pin to a route, an area, a counter or confetti. The step
`graphic` of `edit_film` takes a place in percent of the picture at a moment of the film. The app
finds that place in the video, follows it through the shot and keeps the graphic on it, also when
the clip is moved, cut or played at another speed. With few details in the picture it says so.
Six kinds (`bar`, `counter`, `viewfinder`, `frame`, `confetti`, `progress`) stand on the screen instead.

`curve` of the step `speed` is a speed ramp of three to nine points.

## Sounds of the edit

Whooshes, risers and hits are made by the app itself, so they need no AI and cost nothing. An
accent belongs to a cut, not to a time: it moves when the film changes and goes when its clip goes.
`make_film` places them when the template asks for them (`accents`: none, style or full), `edit_film`
has the steps `accent`, `breath` and `music_muffle`.

## Who does what

The settings ("Nastavenia", part AI) give each job to one model:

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

Making sound therefore allows Codex more than directing does. So the descriptions an AI writes for
it are cut down to plain words first (no paths, addresses, quotes or line breaks), what it answers
is never handed on to the AI that asked, and everything the Sound skill does not need is off.

## Films from other people

A film file names its videos and sounds. Before anything uses such a path, `apps/desktop/src/places.rs`
judges it by its text: drives of this computer are fine, network servers only when the person took
videos or films from them before. Anything else is looked for beside the film and shown as missing.
FFmpeg opens local files only (`-protocol_whitelist file`). The conversation ids a film keeps are
used only when they look like ids, so they cannot become options of an AI program.

GPT and Claude are started as the programs already installed on the computer, with the sign-in kept
by those programs. The app never reads it. Each request gets its own short-lived tool server on this
computer, all other tools of the program are switched off, and it works in an empty folder.

Models with their versions, thinking levels and what is left of the plan are read from the programs:
from Codex over `codex app-server`, from Claude Code with control requests in its print mode
(`initialize`, `get_settings`, `get_usage`). No model is asked, so it costs nothing. The requests of
Claude Code are not a documented interface; when a version does not answer them, the app falls back
to the names that always mean the newest model (`opus`, `sonnet`, …) and shows no rest of the plan.

Every tool schema has to stay plain: Codex silently leaves out a tool whose schema has a list of
fixed shape (`items` as a list). A test in `crates/aero-mcp/src/server.rs` guards that.

## Music from ElevenLabs

Optional, for a person who has an account and a key there; without one nothing changes. In
the settings, part AI, choose ElevenLabs for music and paste the key. Music over a key needs a paid plan of
ElevenLabs, and every track costs credits of that account.

- Only words and numbers are sent: the description, sections, length and the second of the high
  point. No footage, no file names, no positions.
- The app first asks for a plan of the track (`/v1/music/plan`, free), moves its parts so that one
  begins exactly at the high point, removes everything that would be sung, and then has the track
  made (`/v1/music`, model `music_v2_5`). An order that may have been paid is never repeated by
  itself.
- Another take changes the plan of the first one.
- The key is checked against the account when it is saved. It is kept, not encrypted, in the app's
  config folder (`%APPDATA%\studio.aerodirector.desktop\music.json`) and is never sent back to the UI.
- `make_music` works the same for the directing AI, up to 600 seconds instead of 180. New sounds are
  still made by GPT.
- `AERODIRECTOR_ELEVENLABS_STAND_IN=http://127.0.0.1:<port>` points the app to a stand-in on the
  same computer, for tests.

## Own model

An OpenAI-compatible endpoint (OpenAI, OpenRouter, a local server), a
model name and an optional API key. The key is kept in the app's config folder
(`%APPDATA%\studio.aerodirector.desktop\ai.json`) and is never sent back to the UI.

Choose "Vlastný model" for directing. Sending a request sends your text, the tool list and
the clip list (file names, frames and the day of filming) to the endpoint; nothing is sent
otherwise. It also gets small pictures of the footage and the film when it looks at them (a model that cannot see gets the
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
- **Codex through the same panel** (2026-12-28): "put a circle around the building with the blue
  roof, call it Dielňa, and let the shot from above run fast, slow, fast" ended with the circle on
  the right roof, following it, and a curve of its own. It used `grid` to find the place.
- **Claude through the panel, with a learnt style** (2026-12-31): "a film of 60 seconds the way I
  like it" read the guide `taste`, took the template `moj-styl` by itself and ended with seven shots
  of 6 to 11 seconds; GPT watched and listened to it, and Claude moved the party onto the high point
  of the music.
- **Not tried yet:** Codex through `--mcp`.
