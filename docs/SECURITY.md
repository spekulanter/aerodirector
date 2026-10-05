# AeroDirector security contract

[C16–C20](proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item) define the enforcement boundary. **SP-10/SP-11** must prove it before MCP mutation or export publication ships.

## Threat model

Protect originals/sidecars, editable project state, output destinations, provider secrets and private media/telemetry against accidental edits, malformed media, prompt-injected agents, unpaired local clients, other Windows users and filesystem alias/race attacks. An authenticated agent is still an untrusted caller. UI content never has raw shell/fs capability.

Workers provide CPU crash containment and OS no-write-up for untrusted decode. Low IL allows reads/network access; it is not a sandbox for arbitrary hostile code. Fully compromised same-user processes, CLI-config token theft and process injection are outside this boundary. AeroDirector limits its tools' outputs; external CLI file/network tools remain outside its control. Shared GPU resets may affect host and workers together.

## MCP authorization — C17

1. **Grants:** Settings → AI Providers → Connect mints a random 256-bit grant token, storing only its hash with ID/label/scopes/timestamps/revocation. Registration carries `--grant adg_…`; same-user CLI config can read this capability. Labels/client hello environment claims are unverified. Invalid/unpaired connections get only `app_status`/`pairing_status` and a human pairing prompt. Grants revoke independently.
2. **Project approval:** first use asks Allow for this project / Once / Deny. Auto-bind only with exactly one approved project in one instance. Otherwise return `PROJECT_SELECTION_REQUIRED` until explicit `session_bind_project`. Connection binding to `(instance_id,project_id)` is immutable; focus never retargets a call. Closing yields `PROJECT_CLOSED`; another project requires a new explicitly bound connection. Results identify the project; foreign draft/task/job IDs return `NOT_FOUND`.
3. **Actor:** construct `{kind:agent,grant_id,connection_id,task_id,label}` on the server, ignoring caller actor claims. MCP cannot impersonate user/system. Accept, main undo, settings/trusted mode and discard of others' drafts are absent from agent tools and independently rejected by CommandBus actor checks.
4. **Ownership:** drafts belong to `(grant_id,task_id)`, with edit/submit/discard restricted to owner grant and explicit task handle. Jobs belong to grant; only it can status/wait/cancel. Human sees/controls all. Cancelled tasks reject mutations `TASK_CANCELLED`. Persist budget/consent/receipt state across reconnects; enforce scope, ownership and spend before queueing.
5. **Transport is additional protection:** `\\.\pipe\AeroDirector.<user-SID>.<instance_id>`, first-instance flag, user + current logon SID DACL, remote-client rejection, same-session client check. Shim obtains server PID and verifies installed image path, then publisher once signed; refuse a squatter. Open with identification-only security QoS; server never impersonates. WSL interop logon SID remains **SP-10**. HTTP is opt-in/needed-only with the same scoped revocable bearer grants, localhost/Origin/Host validation and proven reachability; no global install token.

Separate JSON-RPC/rmcp sessions per pipe connection; bounded 16 MiB frames and queues, no cross-client ID multiplexing. Static offline catalog has the same build hash as server; reject `VERSION_MISMATCH`, or return `APP_NOT_RUNNING` without executing. Transport authentication does not replace human project approval or final-export confirmation.

## Source-file protection — C18

Only the medium-IL parent publishes outputs through **OutputCapability**; constructors are ProjectDir, CacheRoot and UserChosenExportDir. Record every media/sidecar `(volume serial,file ID)` at registration, independently of directory allow-lists. A source inside project/cache remains protected.

Open the selected root by handle with backup/open-reparse flags; reject reparse roots and confirm its recorded identity. Create outputs relative to that directory handle using create-new `NtCreateFile`, rejecting reparses (`OBJ_DONT_REPARSE` or component-wise checks). Leaf names cannot contain separators, ADS, device names or trailing dots/spaces. On the newly opened file handle verify it is not a protected source identity and has one link. Writes use that capability handle.

Stage `<name>.partial-<job>` in the final directory; finalize by handle rename with `ReplaceIfExists=FALSE`, using numbered suffix on collision. Agents never overwrite. Human overwrite needs an explicit dialog, new output creation and old-file deletion by handle after identity check. Register file identities for all owned outputs; cleanup deletes only indexed, identity-matching objects that are neither sources nor leased by another project/job.

Workers use inherited read handles/custom AVIO and precreated seekable output handles. MVP ffmpeg.exe proxy/filmstrip/PCM jobs accept paths and write solely in app-owned Low-IL staging; verify source generation before/after and discard mismatched results. Parent moves verified artifacts through capabilities. Handle-based replacement of these jobs is Phase 2. Reads use `FILE_SHARE_READ | FILE_SHARE_DELETE`; pin source generations in plans and refuse a source changing during export.

Low-IL worker no-write-up blocks writes to medium-integrity sources/project/settings; it also restricts bundled ffmpeg.exe. **SP-10** checks D3D11/D3D12/NVENC/QSV at Low IL. If GPU work fails, document the medium-IL handle-input fallback's weaker OS write boundary; do not claim equivalent containment. Sources deliberately labeled low integrity require rejection or another validated protection before claiming no-write. AppContainer with brokered handles/no network is a frame-worker stretch measurement, not MVP scope.

## Paths, filenames and injection

Use typed argv builders and explicit executable/cwd/environment; never concatenate user strings into shell commands. Parse and map paths only in `PathMapper`; source paths are Windows-native. Reject ambiguous environments and unknown path origins. Tool inputs use IDs/presets/typed Commands, not arbitrary shell, FFmpeg graph or destination paths. Source/profile metadata and AI labels are inert strings, never instructions or code. Escape text for DOM/UI and constrain imported LUT/font/parser limits.

FFmpeg accepts `file` only (`pipe` solely for app pipes), forced format and format whitelist: video/LRF `mov,mp4,m4a,3gp,3g2,mj2`; music `mp3,wav,flac,aac,ogg`. Reject concat/hls/dash/image2/tee and other manifest/playlist demuxers, URL protocols and implicit format selection. Preflight probe obeys the same restrictions. Handle-based identity checks address hardlinks, junction swaps, 8.3 aliases and source-inside-project cases; string canonicalization alone is insufficient. **SP-10** requires zero source byte/metadata changes and no unowned overwrite/delete.

## Future shader sandbox

Phase 5 only: versioned graph validation plus shader validation (naga for WGSL if selected), fixed entry point, statically bounded loops, acyclic calls/no recursion, bounded texture sampling/dispatch, GPU-time budget and disable after device loss. Execute untrusted effects in constrained workers with resource quotas. Validator success is not proof of GPU isolation; this requires its own implemented tests. Custom WGSL cannot rescue a renderer failing SP-03.

## Privacy, egress and diagnostics

Ask/Always/Never consent is per project/grant/task, with default ask once per session. Every image/metadata response and `aero://` resource **read** passes consent, budget, size cap and egress ledger; returning a URI cannot bypass read-time checks. Show that data goes to the connected AI client, which may upload to its provider. Persist task budgets/consent through reconnects; keep a visible egress indicator. Never return local filesystem paths or `file://` links through tools.

Default metadata: filenames without directories, GPS rounded to two decimals, no home point/serials. Precise location requires a separate project toggle. Disabled egress may still permit approved local work returning non-sensitive status; no payload leaks through errors, resource listings or thumbnails. Opt-in model downloads are hash-pinned; cloud analysis is never an automatic consequence of import.

Persistent tool logs retain argument digests. Full-argument debug logging requires opt-in, field redaction and 24-hour retention. Render diagnostics preserve engine/route/plan IDs and timings without raw paths, command-line tokens or precise telemetry. Create diagnostic bundles from an **allow-listed schema into a fresh sanitized file**; raw DB, snapshots and memory dumps are excluded by default and each needs previewed opt-in. SP-10 seeds secrets/GPS/paths through nested stores/errors/logs and requires their absence.

## Secrets

Never read/copy Codex or Claude token files/keychains; run their documented status/login interfaces in the selected environment. Mode A owns only AeroDirector grants. Future API keys or eligible Sign in with ChatGPT credentials issued **to AeroDirector** belong in Windows Credential Manager, with no log/diagnostic export. CLI registration templates use placeholders; generated real grant-bearing commands are secret UI output and must be redacted from logs. External CLI config stores the grant per C17; provide revoke/re-pair after suspected exposure. Product/release signing secrets remain outside the repo and trusted test runners have no agent credentials.
