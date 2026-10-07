# Codex integration

**MVP ships Mode A:** the user runs their own interactive Codex and connects it to AeroDirector's MCP server; an Open in Codex action assists launch. No API key is required for the subscription flow. AeroDirector supplies project truth through authorized tools; it does not run a subscription CLI headlessly. [Rulings 5–6](proposal/POLLY_SYNTHESIS.md) govern licensing/policy; [bridge research](research/codex-bridge-wsl.md) records the 2026-10-05 snapshot.

## Setup and detection

Select NativeWindows or WSL distro/user first. Discover actual binary/version in that environment, then run a bounded `codex login status`, capturing exit **and stderr**. Exit 0 is not enough: known version-specific messages distinguish ChatGPT from API-key authentication. Classify ChatGpt / ApiKey / Other-Unknown / NotSignedIn / ProbeFailed; suppress masked key fragments. Exit 1 can be config/auth-load error, not only signed-out. No credential files/keychain entries are read. Status does not establish quota, model entitlement or successful inference; prove MCP workflow in **SP-11**.

If login is needed, open that environment's interactive `codex login` (or documented device-auth flow). Do not accept/copy tokens or silently switch environments. Windows and WSL logins/configs are independent. The installed WSL CLI `codex --version` and `codex --help` were rechecked at version 0.160.0 on 2026-10-05. `codex mcp-server` was removed: it is absent from installed help. `codex mcp` remains the command for registering external MCP servers; `codex app-server` is a separate experimental interface, not a replacement MCP server for this workflow. Native executable/auth/MCP behavior remains independently gated.

The installer exposes its actual per-user shim path; the paths below are **illustrative future setup**, not installed binaries. Settings → AI Providers → Connect produces the grant token and registration command. Registration is a user-selected Configure operation, not an implicit write during discovery. Use the generated installed path and token instead of these placeholders:

```powershell
# Native Windows PowerShell
codex mcp add aerodirector -- 'C:\Users\YOU\AppData\Local\Programs\AeroDirector\aerodirector-mcp.exe' --grant 'adg_REPLACE_FROM_CONNECT'
codex mcp list
```

```bash
# WSL Bash: PathMapper must confirm the mounted Windows install path
codex mcp add aerodirector -- '/mnt/c/Users/YOU/AppData/Local/Programs/AeroDirector/aerodirector-mcp.exe' --grant 'adg_REPLACE_FROM_CONNECT'
codex mcp list
```

WSL requires Windows interop and matching session/logon SID (**SP-10/SP-11**). Disabled interop offers the opt-in HTTP mirrored-network alternative only after reachability testing; do not assume NAT localhost works. Never map media paths by hardcoded `/mnt/c` rules.

Codex config defaults to `~/.codex/config.toml` in the selected environment; trusted project config is also supported. Equivalent user configuration:

```toml
[mcp_servers.aerodirector]
command = 'C:\Users\YOU\AppData\Local\Programs\AeroDirector\aerodirector-mcp.exe'
args = ["--grant", "adg_REPLACE_FROM_CONNECT"]
startup_timeout_sec = 15
tool_timeout_sec = 60
required = false
```

For interactive Mode A, default `required = false`: a missing, incompatible or unavailable shim must not prevent the user from starting their unrelated Codex session. Set `required = true` only if the packaged shim's complete offline catalog is guaranteed by SP-11, including startup with AeroDirector stopped; calls then return `APP_NOT_RUNNING` without blocking CLI initialization. This client setting never weakens AeroDirector authorization.

For WSL, change only `command` to its verified interop path. Any enabled/disabled tool filters must use the actual generated catalog, not older research example names. CLI tool approval controls are additional protection; they cannot grant privileges denied by AeroDirector. The [official MCP guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#configure-with-configtoml) documents registration/configuration and default startup/tool timeouts of 10/60 seconds; re-check with each supported CLI update.

Grant tokens are AeroDirector capabilities stored in user CLI config, revocable from the app, not provider credentials. First project use requires human approval and an immutable connection binding. Multiple projects return `PROJECT_SELECTION_REQUIRED`; a focus change never retargets work. See [security](SECURITY.md#mcp-authorization--c17), [MCP tool contract](MCP_DESIGN.md), and the counterpart [Claude Code setup](CLAUDE_CODE_INTEGRATION.md).

## Timeouts, jobs and offline behavior

V1 `task_start` creates the durable task using a per-grant bootstrap request ID; `task_get` returns its state, type, consent and remaining budgets after reconnect. `draft_create` requires the existing `task_id` in V2. Default per-task grant ceilings are 240 calls, 64 images, 6 previews, 800 mutations and 30 minutes; task-type defaults may be lower, and only the human raises budgets. Metadata and pixels have separately gated and ledgered egress. V1 `render_list_presets` returns `prs_` IDs for final-render selection.

Return a durable job handle for work expected to exceed five seconds. Image tools return inline within five seconds or defer via `job_id`. V1 includes `job_status`, `job_wait` and `job_cancel`. `job_status`, bounded `job_wait` (≤45 s) and `job_cancel` stay within the 60-second tool timeout. Increasing timeout is not a substitute for resumable jobs/receipts. Disconnect does not automatically cancel a committed operation; retry with the same request ID or query its receipt. Task/grant budgets and ownership persist across shim reconnects.

Shim stdout contains MCP protocol only, diagnostics on stderr. Its full static catalog works with the app down, returning `APP_NOT_RUNNING` on calls. Compare catalog hashes on connect; reject version mismatch. Test image usability; provide resource + text fallback when unsupported, with resource-read consent still enforced. Native shim named-pipe server authentication is separate from grant authorization. V2 `preview_render` completes with a contact sheet, lint and a user-openable `preview_id`; the MP4 is not readable via MCP. Repeated previews with unresolved error lint return `LINT_UNRESOLVED` unless explicitly acknowledged and logged; task-type exclusions return `TOOL_NOT_IN_TASK_TYPE`. Phase 2 imports use `media_list_import_roots`, `media_request_import` and `media_import{selection_id}`; no path arguments or results are exposed, and an unready human selection returns `SELECTION_PENDING`.

## App-server, Sign in with ChatGPT and Mode B

`codex app-server` is a richer thread/turn/approval interface, distinct from Codex as an MCP client. Installed 0.160.0 help marks it experimental. Live documentation and pinned schema support statements differ; it is **deferred**, not an MVP production dependency. Do not use the pinned `chatgptAuthTokens` variant described as internal/unstable. If later pursued, verify selected protocol, account/read semantics, approval/cancel behavior and actual support status; retain exact environment/session IDs rather than `--last`.

**Sign in with ChatGPT** is an optional separate app-owned OAuth/plan-usage integration, gated on owner **Q1**, eligibility and current policy. Official guidance distinguishes identity login from permission to use a plan and limits availability by app category; see [OpenAI's quickstart](https://developers.openai.com/siwc/quickstart). It is not permission to copy Codex credentials or to claim universal subscription entitlement. Register/obtain consent and store only credentials issued to AeroDirector if this option is approved later.

Mode B (`codex exec`/app-server driven by the app, including WSL supervision) is not built or shipped in MVP. Revisit only after written OpenAI/Anthropic confirmation for the exact workload, or the eligible official Sign in with ChatGPT route. Phase 3 may instead provide in-app API-key chat. Owner **Q2** confirms externally launched Mode A as the MVP subscription story; user launch does not imply permission to build a headless supervisor.

## Re-verify before accepting an integration

- Binary identity/version and status stderr classifier in both environments; config-error vs signed-out; successful inference distinguished from login state.
- `mcp add`/TOML syntax, config trust, timeout defaults and supported MCP versions for each CLI version.
- Packaged shim path with spaces/Slovak characters, alternate drive mount/distro, disabled interop and session/logon SID; HTTP only when required and tested.
- Pair/grant revoke, immutable project selection, cancelled task, cross-grant handles, receipts/reconnect budgets and clean protocol stdout.
- Frames/resources usable with read-time egress gates; ≥5-second operations return jobs and `job_wait` never exceeds 45 seconds.
- Offline catalog/version mismatch; real Windows/WSL draft→submit→human accept→one-step undo under **SP-11**.
- If later app-server/SIWC is selected: production-support wording, schema/token variant restrictions, eligibility/consent and exact approval/turn/session/cancellation contracts; Mode-B process cleanup tested separately.

Evidence: [AI CLI research](research/ai-cli-mcp.md#2-codex-cli), [bridge auth/config audit](research/codex-bridge-wsl.md#4-codex-authentication-and-subscription-boundaries), [C17/C19/C21](proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item). No live registration, login or provider session was performed while writing this document.
