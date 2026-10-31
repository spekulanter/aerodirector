# Music for your video

Three ways to get a soundtrack that fits the footage. All of them end the same way: a track in the
music library folder that becomes the soundtrack (one undoable edit, cut to the programme length,
fading out at the end).

| Way | Cost | Where it runs | Needs |
|---|---|---|---|
| **Built-in AI composer** (over MCP) | free | in AeroDirector | an MCP client (Claude Code, Codex); it calls `get_music_brief` then `compose_music` |
| **Local model: ACE-Step 1.5** | free | your computer | a graphics card with at least 4 GB (6 GB or more recommended), about 10 GB disk, Python 3.11-3.12, git |
| **ElevenLabs Music** | your plan's credits | their cloud | an API key, internet |

Settings, "Music generation" detects the graphics card and memory and says which of these fit.
"Generate music for this video" (Quick Adjust) builds a short description from the timeline
(length, pace, mood from the look) and sends only that text and the length to the chosen service.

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

## Models looked at and not offered

- **MusicGen** (Meta): weights are CC-BY-NC 4.0, so not for commercial use.
- **Stable Audio Open**: the Hugging Face pages are gated behind a login; licence terms not
  confirmed here.

Figures above come from the project READMEs and model cards as read on 2026-10-31; check the
project pages before relying on them (the sources disagree on exact memory needs).

## What is not verified

No real ElevenLabs request and no real ACE-Step server was run: the client code is tested against
stand-in servers that follow the documented request and response shapes, and the `xi-api-key`
header name comes from general knowledge, not from the page that was read. A first real try may need
small adjustments.
