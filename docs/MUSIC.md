# Music for your video

Four ways to get a soundtrack that fits the footage. All of them end the same way: a track in the
music library folder that becomes the soundtrack (one undoable edit, cut to the programme length,
fading out at the end).

| Way | Cost | Where it runs | Needs |
|---|---|---|---|
| **GPT** ("Nová od GPT", or `make_music`) | counts towards the limits of the ChatGPT plan | at OpenAI, through Codex | Codex, signed in, with its Sound plugin |
| **The app itself** ("Appka" in the form for new music) | free | in AeroDirector, in seconds | nothing |
| **Built-in AI composer** (over MCP) | free | in AeroDirector | an MCP client (Claude Code, Codex); it calls `get_music_brief` then `compose_music` |
| **Local model: ACE-Step 1.5** | free | your computer | a graphics card with at least 4 GB (6 GB or more recommended), about 10 GB disk, Python 3.11-3.12, git |

Settings, "Music generation" detects the graphics card and memory and says which of these fit.
"Generate music for this video" (Quick Adjust) builds a short description from the timeline
(length, pace, mood from the look) and sends only that text and the length to the local server.

## The app itself

`aero-music` composes from a number, a tempo, a mood and a course (`compose.rs`): nine bands
(orchestra, guitars, house, piano, big drums, chillout, folk, synthwave, ambient), several rows of
chords for every mood, a melody made of thoughts that come back, and a breath before the high point.
With a film it takes the tempo whose beats fall on the cuts, puts the bar of the high point on the best
shot, and where the picture turns to something else another melody over other chords begins.
Any instruments can be asked for together. The sounds are computed (`voices.rs`), so no recording and
no licence is involved; a real recording sounds richer. The beats and the high point are stored with
the track, they are not guessed by listening.

## GPT

Up to 180 seconds, no singing; about 100 seconds for a track of a minute including the listening, and one
to two percent of the five-hour allowance (measured 2027-01-01). GPT is asked to be the composer, not a messenger: it works out a theme,
harmony, players and a course of its own, fills all fields of the Sound tool and divides the piece into
sections. A model that hears then listens to its track and may make it once more when something spoils
it (the switch for the second look in the settings). Sent are the description, the length, the second
of the high point, what the last music of this and of other films was like, and, unless it is switched
off in the form, what the film shows: words made of the notes about the shots, and one sheet with a
small picture of each shot and its second. No videos, no names of files, no positions. ElevenLabs gets
the same without the pictures.

The tempo it says and the high point that was ordered are kept with the track and lead the search for
its beats (`beats::expected_rhythm`), because broken rhythms often repeat as well at four thirds of their
own tempo. Before GPT listens to its take the app measures it: a stretch that is nearly silent for
longer than a second and a half (`beats::silent_parts`) is named and has to be made better.
The piece in the composer's words is kept with the track, so that another take can start from it. The
result is
checked, saved to the music library and never overwrites a track. The pages of OpenAI read on
2026-12-28 do not say whether the music may be used commercially.

## Local model setup (ACE-Step 1.5)

Nothing is installed for you; Settings shows the commands to copy:

```bash
git clone https://github.com/ACE-Step/ACE-Step-1.5.git
cd ACE-Step-1.5
uv sync
uv run acestep-api
```

It serves on `http://127.0.0.1:8001`; models download on first run. AeroDirector only talks to a
server on this computer. The REST flow used is `POST /release_task`, `POST /query_result`,
`GET /v1/audio`.

## Creative One Tap ("Surprise me")

If the local ACE-Step server is running when "Surprise me" starts, the soundtrack is written by
the model from a description of the film (mood, style, the cut tempo), waiting up to four minutes.
If the server is off or anything fails, the built-in composer answers instantly instead; the
result line says "AI" when the model made the track. The model does not follow the exact cut
tempo, so cuts land on the beat only with the built-in composer.

## Models looked at and not offered

- **MusicGen** (Meta): weights are CC-BY-NC 4.0, so not for commercial use.
- **Stable Audio Open**: the Hugging Face pages are gated behind a login; licence terms not
  confirmed here.

Figures above come from the project READMEs and model cards as read on 2026-10-31; check the
project pages before relying on them (the sources disagree on exact memory needs).

## What is not verified

No real ACE-Step server was run: the client is tested against a stand-in server that follows the documented request and response shapes. A first real try may need small adjustments.
