# AI control: MCP server and in-app AI Director

Two ways for an AI to edit the open project. Both go through the same typed tools in
`crates/aero-mcp`, which run on the same `aero-api` session the editor uses.

## Rules the AI always gets

- **Protection.** Clips the person made or protected, and pinned ranges, are never changed.
  The AI can add protection and pins but cannot remove them.
- **Frames, not paths.** Times are frames. The AI sees file names only, never full paths, and gets
  no shell and no raw FFmpeg arguments.
- **Revision checks.** Every edit carries the revision from `get_project`; a stale revision is
  refused.
- **Export location.** The AI picks a preset only. Exports go to `exports/` next to the project
  file under a new name and never overwrite.

## Tools

`get_project`, `append_clip`, `split_clip`, `trim_clip`, `move_clip`, `reorder_clip`,
`delete_clip`, `replace_source`, `set_transition`, `set_speed` (50 to 200 percent), `set_look`,
`protect_clip`, `pin_range`, `undo`, `redo`, plus background jobs: `run_one_tap`,
`regenerate_tail`, `regenerate_open_parts`, `export_video`, `job_status`, `cancel_job`.
Thumbnails are not exposed yet.

## External clients (MCP server)

Off by default. Enable it in Settings, "AI control (MCP)". The server listens on this computer
only (`http://127.0.0.1:37411/mcp`) and every request needs the token shown there:

```bash
claude mcp add --transport http aerodirector http://127.0.0.1:37411/mcp --header "Authorization: Bearer <token>"
```

Requests with a browser `Origin` or a foreign `Host` header are refused.

## In-app AI Director

Settings, "AI Director": an OpenAI-compatible endpoint (OpenAI, OpenRouter, a local server), a
model name and an optional API key. The key is kept in the app's config folder
(`%APPDATA%\studio.aerodirector.desktop\ai.json`) and is never sent back to the UI.

In the Studio, "AI Director" opens a request box. Pressing Send sends your text, the tool list and
the clip list (file names and frames) to the endpoint; nothing is sent otherwise. A request may take
up to 16 rounds of tool calls. "Undo these edits" reverts everything the request changed.

## Not covered by tests against a real model

The loop is tested with a scripted model, and the tools with a real MCP client. No real language
model or independent MCP client (Claude Code, Codex) has been run against this yet.
