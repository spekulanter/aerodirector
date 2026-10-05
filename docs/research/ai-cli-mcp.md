# Research: Claude Code, Codex CLI and MCP integration for AeroDirector

- **Phase:** 0 (architecture spike input)
- **Date:** 2026-10-05
- **Scope:** Brief sections 24–30, 45–46 and 51–54 (`Hlavny Prompt.txt`)
- **Status:** Research only. No product code was written.

## Legend

- **VERIFIED**: confirmed against a primary source (official docs URL, local CLI `--help`/output, or a test run on this machine). The source is cited inline.
- **UNVERIFIED**: inference, secondary source (press or blog), or not yet tested. It needs a spike or written confirmation before we rely on it.

## Test machine (all VERIFIED by command output, 2026-10-05)

| Item | Value | Command |
|---|---|---|
| Windows | 10.0.26300.9550 | `cmd.exe /c ver` |
| WSL | 3.0.1.0, kernel 6.18.40.1, Ubuntu 26.04.1, WSL2, **NAT** networking | `wsl.exe --version`, `wslinfo --networking-mode` → `nat` |
| Claude Code (WSL) | `2.1.289 (Claude Code)` at `/home/<user>/.local/bin/claude` | `claude --version` |
| Claude Code (Windows) | `2.1.286 (Claude Code)` at `C:\Users\<user>\.local\bin\claude.exe` | `cmd.exe /c where claude`, `claude --version` |
| Codex (WSL) | `codex-cli 0.160.0` at `/home/<user>/.local/bin/codex` | `codex --version` |
| Codex (Windows) | `codex-cli 0.159.0`. **Two installs found:** `…\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe` and an npm shim `…\AppData\Roaming\npm\codex(.cmd)` | `cmd.exe /c where codex` |
| Auth state | Both Claude installs are logged in with the Pro subscription. Both Codex installs are "Logged in using ChatGPT". | see §1.5 and §2.5 |

Note: the WSL and Windows installs are **independent**. They have separate versions, separate credential stores (`~/.claude` vs `%USERPROFILE%\.claude`) and separate MCP configs. AeroDirector has to treat them as two separate "execution environments".

---

## 1. Claude Code

### 1.1 Auth modes

- **VERIFIED.** Claude Code accepts claude.ai subscription OAuth (Free/Pro/Max/Team/Enterprise), Console API keys, Bedrock/Vertex/Foundry credentials, and `CLAUDE_CODE_OAUTH_TOKEN` (a one-year token from `claude setup-token`, which "requires Claude subscription"). Source: https://code.claude.com/docs/en/authentication and `claude --help` ("setup-token … (requires Claude subscription)").
- **VERIFIED.** Authentication precedence is: cloud provider env → (auth token) → `ANTHROPIC_API_KEY` → `apiKeyHelper` → `CLAUDE_CODE_OAUTH_TOKEN` → Anthropic profile → subscription `/login`. If `ANTHROPIC_API_KEY` is present, it wins over the subscription and bills the API. Source: the authentication page, "Authentication precedence".
  - **Implication:** when AeroDirector spawns `claude`, it must **not** inject `ANTHROPIC_API_KEY`. It should show a warning when that variable is already set in the user's environment, because otherwise "subscription mode" silently becomes API billing.
- **VERIFIED.** Credentials are stored at `~/.claude/.credentials.json` on Linux/WSL and at `%USERPROFILE%\.claude\.credentials.json` on Windows (the macOS equivalent is the Keychain). Source: the authentication page. **AeroDirector must never read these files** (brief §26).
- **VERIFIED.** `--bare` (which the docs call "the recommended mode for scripted and SDK calls" and which "will become the default for `-p` in a future release") **never reads OAuth/keychain**. It accepts only `ANTHROPIC_API_KEY` or `apiKeyHelper`. Sources: https://code.claude.com/docs/en/headless and `claude --help`.
  - **Implication:** a subscription-backed headless bridge must **not** use `--bare`. If `-p` defaults to bare mode in a future release, subscription-backed `-p` could stop working unless a flag opts back out. This is a **major forward-compatibility risk** (see R2).

### 1.2 Headless / programmatic surface (VERIFIED against `claude --help` v2.1.289 and the headless docs)

| Need | Flag(s) |
|---|---|
| Non-interactive run | `-p/--print` |
| Machine output | `--output-format text\|json\|stream-json`. `json` returns `result`, `session_id`, `total_cost_usd` and usage. `stream-json` needs `--verbose`. Add `--include-partial-messages` for token deltas. |
| Streaming input (multi-turn on one process) | `--input-format stream-json` (requires `-p`). `--replay-user-messages` echoes input. |
| Structured final answer | `--json-schema '<schema>'` → `structured_output` field |
| MCP servers | `--mcp-config <file-or-json…>`, `--strict-mcp-config` (ignore every other MCP config) |
| Tool allow/deny | `--allowedTools "mcp__aerodirector__*"`, `--disallowedTools`, `--tools ""` (disables **all** built-in tools) |
| Permission mode | `--permission-mode acceptEdits\|auto\|bypassPermissions\|manual\|dontAsk\|plan` |
| Unattended prompts | `--permission-prompts host\|none`, `--permission-prompt-tool <mcp tool>` (lets an MCP tool answer permission prompts, so they can be routed into the AeroDirector UI) |
| Lock-down | `--restricted` (removes Bash/PowerShell/WebFetch etc., ignores user/project/local settings, confines file tools to working dirs, refuses bypassPermissions), `--safe-mode`, `--setting-sources` |
| Sessions | `--session-id <uuid>`, `-r/--resume <id>`, `-c/--continue`, `--fork-session`, `--no-session-persistence` |
| Misc | `--model`, `--fallback-model`, `--effort`, `--append-system-prompt`, `--max-budget-usd` (API only), `--add-dir` |

Further behaviour of the stream (all VERIFIED from the headless docs):
- **`system/init` event:** reports the model, tools and `mcp_servers[{name,status}]`, plus `mcp_server_errors` when entries are invalid. It also carries a `capabilities` array for feature detection, so we can avoid version-string checks.
- **`system/api_retry` event:** carries an `error` category (`rate_limit`, `authentication_failed`, `billing_error`, `overloaded`, …). This is the hook for the brief §53 "Claude unavailable / limit reached" UI.
- **Waiting for MCP servers:** with `-p --mcp-config`, Claude waits up to `MCP_TIMEOUT` (default 30 s) for servers to connect.
- **Cancellation:** SIGTERM gives exit 143 and leaves the turn unfinished. SIGINT ends the turn cleanly. On Windows the equivalent signalling from a parent process has **not been verified** (spike S4).
- **⚠ Untrusted directories:** `-p` skips the workspace trust dialog and **runs the hooks and `.mcp.json` servers found in the cwd**. The headless doc says: "Without `--bare`, a `-p` session runs the hooks in a project's `.claude/settings.json` and connects the servers in its `.mcp.json`, even in a folder you've never trusted". So AeroDirector must spawn `claude` in a cwd it controls (for example `%LOCALAPPDATA%\AeroDirector\agent-workdir\<session>`), **not** in a user footage folder.

### 1.3 MCP configuration in Claude Code (VERIFIED: `claude mcp add --help` and https://code.claude.com/docs/en/mcp)

```bash
# stdio (recommended for AeroDirector – see §3.4)
claude mcp add --scope user aerodirector -- "C:\Program Files\AeroDirector\aerodirector-mcp.exe"
# from WSL (Windows exe launched through WSL interop)
claude mcp add --scope user aerodirector -- "/mnt/c/Program Files/AeroDirector/aerodirector-mcp.exe"
# Streamable HTTP (optional)
claude mcp add --transport http --scope user aerodirector http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"
# JSON form
claude mcp add-json aerodirector '{"type":"stdio","command":"…","args":[]}'
```

- **Scopes (VERIFIED):** `local` is the default (current project only, stored in `~/.claude.json`), `project` is stored in `.mcp.json` and shared through version control, and `user` covers all projects (stored in `~/.claude.json`). For a global app tool, **`--scope user`** is the right choice.
- **Transports (VERIFIED):** `-t stdio|sse|http`. SSE is deprecated.
- **Headers (VERIFIED):** HTTP servers support static `--header` and dynamic `headersHelper` (a command that prints JSON headers), which could fetch a rotating token from AeroDirector.
- **Permission-rule names (VERIFIED):** `mcp__<server>__<tool>`. The glob `mcp__aerodirector__*` is allowed (https://code.claude.com/docs/en/permissions).
- **Limits and timeouts (VERIFIED):**
  - MCP output is capped by `MAX_MCP_OUTPUT_TOKENS`, default 25,000.
  - Text results without images that exceed 50,000 chars are saved to a file. The per-tool `_meta["anthropic/maxResultSizeChars"]` raises that threshold.
  - The per-call `MCP_TOOL_TIMEOUT` defaults to about 28 h.
  - The idle timeout is 5 min for HTTP and 30 min for stdio (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`).
- **Images (VERIFIED):** "When an MCP tool returns a PNG, JPEG, GIF, or WebP image, Claude sees the image inline … may be scaled down or compressed." Contact sheets as `image` content therefore work in Claude Code.
- **Per-call approval (VERIFIED):** setting `_meta["anthropic/requiresUserInteraction"]: true` on a tool forces approval on every call. Under `dontAsk` such a tool is denied. This fits `render.final`.
- **Elicitation (VERIFIED):** supported through an interactive dialog. On protocol 2026-07-28 Claude Code declares `elicitation: {form:{}, url:{}}`. Under `--permission-prompts none`, unanswered elicitations are **cancelled**.
- **Resources (VERIFIED):** usable as `@server:uri` mentions. Claude Code also exposes list/read resource tools.
- **Protocol runtime (VERIFIED):** Claude Code has two MCP client runtimes. v1 is TS SDK 1.x (protocol ≤ 2025-11-25). v2 is TS SDK 2.0 and adds **2026-07-28**. v2 is the default on recent versions in most sessions. It negotiates 2026-07-28 with HTTP servers and is rolling out negotiation for stdio. The env vars `MCP_SDK_GENERATION=v1|v2` and `MCP_PROTOCOL_NEGOTIATION=auto|legacy` control this. **AeroDirector's server must speak both 2025-11-25 and 2026-07-28.**
- **Windows-native install (VERIFIED, https://code.claude.com/docs/en/setup):**
  - Install with `irm https://claude.ai/install.ps1 | iex` (PowerShell), the CMD installer, or `winget install Anthropic.ClaudeCode`. WinGet installs do not auto-update.
  - Git for Windows is optional. Without it, the shell tool is PowerShell.
  - Native Windows lacks sandboxing ("Not supported"). WSL2 supports it.
  - In WSL you "install and launch `claude` inside the WSL terminal".

### 1.4 Policy: can a third-party desktop app drive the user's subscription-authenticated `claude`?

Primary sources (all VERIFIED, quoted):

1. https://code.claude.com/docs/en/legal-and-compliance, "Authentication and credential use":
   > "**OAuth authentication** is intended exclusively for purchasers of Claude Free, Pro, Max, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications."
   >
   > "**Developers** building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication … Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow."
   >
   > "…Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?*"
   >
   > "Advertised usage limits for Pro and Max plans assume ordinary, individual usage of Claude Code and the Agent SDK."
2. The same page, "Can customers offer Claude Code in their products?": "preinstalling or running Claude Code in your products … requires agreeing to our Commercial Terms of Service" and two conditions. First, the binary must not be modified, and its auth methods (including Claude-account sign-in) must not be removed or restricted. Second, there must be no paying for, reselling or intermediating usage: "Each end user must authenticate with their own … Claude subscription plan credentials". It also covers naming: you may say in plain text that your product "runs Claude Code", but you must not use Claude Code/Anthropic names or logos in your product or feature name.
3. https://code.claude.com/docs/en/agent-sdk/overview: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." The branding rules for Agent SDK partners say "Claude Agent"/"Powered by Claude" are allowed and "Claude Code" is **not** permitted.
4. https://support.claude.com/en/articles/15036540 (last updated 2026-06-16): the planned "Agent SDK credit" listed `claude -p` and "Third-party apps that authenticate with your Claude subscription through the Agent SDK" as subscription-eligible usage under a separate credit. That change was **paused on 2026-06-15**: "We're pausing the changes to Claude Agent SDK usage described below."

Secondary sources (UNVERIFIED press and partner blogs; used only for the timeline):
- Subscription OAuth was blocked in third-party tools in January 2026, then tightened in the docs on 2026-02-19 and enforced from 2026-04-04 (VentureBeat, WinBuzzer).
- An Agent-SDK credit scheme was announced on 2026-05-13 and paused on 2026-06-15 (VentureBeat, Zed blog, The Decoder).
- The Zed blog (2026-05-14 with a 2026-06-16 update) says Zed runs the user's **unmodified `claude`** and reports Anthropic's support for that approach. The JetBrains thinkrail issue #437 states that "June 2026: Zed confirmed Anthropic's support for their Agent SDK approach using unmodified Claude Code" (UNVERIFIED, second-hand).

**Assessment (UNVERIFIED interpretation; needs written confirmation from Anthropic):**

| Mode | Status |
|---|---|
| **A. User runs Claude Code themselves (terminal/IDE/Desktop) and it connects to AeroDirector's MCP server** | ✅ Clearly ordinary Claude Code use. No credential handling by us. **Ship this as the baseline.** |
| **B. AeroDirector spawns the user's own installed, unmodified `claude -p` / `stream-json`. The user signed in through Claude Code's own `/login`. We never touch tokens.** | ⚠️ **Gray zone.** It matches "end user signing in to the unmodified Claude Code binary with their own subscription" and the Zed-style pattern. It conflicts with "developers … should use API key auth" and "not … route requests through … Pro/Max credentials on behalf of their users". Policy changed four times in 2026. **Make it opt-in, label it experimental, and get written confirmation (Anthropic sales/partner contact) before GA.** |
| B': Bundle or preinstall `claude` with AeroDirector | ❌ Requires accepting the Commercial Terms. Avoid it: detect the user's install only. |
| C. AeroDirector's own "Sign in with Claude" OAuth, or reading `.credentials.json` / `CLAUDE_CODE_OAUTH_TOKEN` | ❌ Explicitly prohibited. Also prohibited by brief §26. |
| D. User-supplied Anthropic API key (Agent SDK or Messages API) | ✅ Fully sanctioned (brief §28 provider 3). |

If B ships: do not call the feature "Claude Code" as a product or feature name or use the logo. The plain-text phrase "Uses your installed Claude Code" is allowed per the legal page.

### 1.5 Detecting install and auth without touching credential files (VERIFIED)

- **Install:** on Windows use `where claude` (`claude.exe`). For WSL, run `wsl.exe -l -v` and then `wsl.exe -d <distro> --exec bash -lc "command -v claude"`.
- **Version:** `claude --version` returns `2.1.289 (Claude Code)`.
- **Auth:** `claude auth status --json` (JSON is the default; `--text` is also available). Actual output on this machine, with personal fields redacted:
  ```json
  {"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"<redacted>",
   "orgId":"<redacted>","orgName":"<redacted>","subscriptionType":"pro", "...": "..."}
  ```
  Read only `loggedIn`, `authMethod` and `subscriptionType`. **Do not log or persist** email/org.
  - **Logged-out output and exit code: UNVERIFIED** (spike S1).
- **MCP connected:** use `claude mcp get aerodirector` / `claude mcp list` (these health-check servers). In `-p` runs, use `system/init.mcp_servers[].status`.
- **Diagnostics:** `claude doctor`.

---

## 2. Codex CLI

### 2.1 Auth (VERIFIED, https://developers.openai.com/codex/auth → learn.chatgpt.com/docs/auth)

- **Sign-in options:** "Sign in with ChatGPT for subscription access" or an API key (`printenv OPENAI_API_KEY | codex login --with-api-key`). Device-code login is available with `codex login --device-auth`. Enterprise access tokens use `--with-access-token`.
- **Credential storage:** cached in `~/.codex/auth.json` (plaintext) or the OS keyring (`cli_auth_credentials_store = file|keyring|auto|ephemeral`). **Never read it.**
- **Status command:** `codex login status`. Output on this machine (WSL and Windows): `Logged in using ChatGPT`, exit 0.
  - **Logged-out text and exit code: UNVERIFIED** (spike S1).
- **Programmatic use:** the docs say "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs." `codex exec` "reuses saved CLI authentication by default". A ChatGPT-account flow for CI exists but is described as "advanced"; "API keys are still the recommended default for automation."

### 2.2 `codex exec` (VERIFIED: `codex exec --help` v0.160.0 and https://developers.openai.com/codex/noninteractive)

- **Output:** progress goes to stderr and the final message to stdout. `--json` turns stdout into a JSONL event stream (`thread.started{thread_id}`, `turn.started`, `item.started|completed` for agent_message/reasoning/command_execution/file_change/**mcp tool calls**, `turn.completed{usage}`, `turn.failed`, `error`).
- **Structured output:** `--output-schema <file>` and `-o/--output-last-message <file>`.
- **Sandbox:** `-s/--sandbox read-only|workspace-write|danger-full-access`. The default for `exec` is **read-only**. `--full-auto` is deprecated.
- **Approvals:** `-a/--ask-for-approval on-request|never` and `--approve-for-me`.
- **Isolation:** `--ignore-user-config`, `--ignore-rules`, `-c key=value` config overrides, `-C/--cd`, `--skip-git-repo-check` (Codex otherwise **requires a git repo**), `--ephemeral` (no session files), `-i/--image`.
- **Resume:** `codex exec resume <SESSION_ID|--last> [PROMPT]`, plus `codex exec fork`.
- **Required MCP servers:** if an MCP server is configured with `required = true` and fails to start, `codex exec` exits with an error. This is useful to fail fast when AeroDirector is not running.

### 2.3 MCP in Codex (VERIFIED: `codex mcp add --help` and https://developers.openai.com/codex/mcp)

```bash
codex mcp add aerodirector -- "C:\Program Files\AeroDirector\aerodirector-mcp.exe"   # stdio
codex mcp add aerodirector --url http://127.0.0.1:<port>/mcp --bearer-token-env-var AERODIRECTOR_MCP_TOKEN  # streamable HTTP
```

```toml
# ~/.codex/config.toml  (or project .codex/config.toml, trusted projects only)
[mcp_servers.aerodirector]
command = "C:\\Program Files\\AeroDirector\\aerodirector-mcp.exe"
args = []
startup_timeout_sec = 10        # default 10
tool_timeout_sec = 60           # default 60  ← long renders must be async jobs
required = false
default_tools_approval_mode = "writes"   # auto|prompt|writes|approve; "writes" prompts for tools NOT marked read-only
# enabled_tools / disabled_tools / tools.<tool>.approval_mode / tools.<tool>.output_token_limit
```

- **Supported features:** stdio (with env), Streamable HTTP (bearer token, static/env headers, `http_headers_helper`, OAuth with CIMD/DCR), and the server `instructions` field. Codex reads the first 512 chars of `instructions` as server-wide guidance, so keep them self-contained.
- **Shared config:** the ChatGPT desktop app, Codex CLI and IDE extension share the same MCP config.
- **Annotations:** the `writes` approval mode relies on the read-only marking, presumably `readOnlyHint`. UNVERIFIED: the exact field Codex reads (spike S6).
- **Image content in tool results:** **UNVERIFIED** for Codex. The docs do not mention it (spike S6).
- **⚠ `codex mcp-server` has been removed (VERIFIED):** "The `codex mcp-server` command and standalone `codex-mcp-server` binary have been removed. Use the Codex app server instead." Sources: https://developers.openai.com/codex/cli/reference and /codex/sdk. Locally, `codex mcp-server --help` just prints top-level help, and the subcommand is absent from `codex --help`.

### 2.4 `codex app-server` (VERIFIED: `codex app-server --help` and https://developers.openai.com/codex/app-server)

- **Purpose:** it is "the interface Codex uses to power rich clients (for example, the Codex VS Code extension) … authentication, conversation history, approvals, and streamed agent events". It is marked `[experimental]` in the CLI help.
- **Protocol:** JSON-RPC 2.0 over **stdio JSONL** (default), `unix://`, or `ws://IP:PORT` (experimental, "unsupported"). Schemas come from `codex app-server generate-json-schema` / `generate-ts`.
- **RPCs:**
  - Threads and turns: `thread/start|resume|fork`, `turn/start|interrupt|steer`.
  - Approvals: command/file approvals, **MCP elicitation requests**, MCP tool-call approvals.
  - Accounts: `account/read`, `account/login/start` (`apiKey|chatgpt|chatgptDeviceCode|chatgptAuthTokens`), `account/updated`, and **`account/rateLimits/read`**.
- **Fit for AeroDirector:** app-server is a richer bridge than `exec --json`. It supports approvals in our UI, steering, interrupt and rate-limit display (brief §53).

### 2.5 OpenAI policy for third-party apps using a ChatGPT plan

- **VERIFIED: "Sign in with ChatGPT" (SIWC) with ChatGPT plan usage** is OpenAI's official route for third-party apps (sources: https://developers.openai.com/siwc, /siwc/quickstart, /siwc/token-sharing-open-source, the cookbook at https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt, and the user doc at https://learn.chatgpt.com/docs/sign-in-with-chatgpt).
  - The app runs its own OAuth (PKCE, loopback callback, dynamic client registration, persistent `ext_agent_host_id`), and the user consents to "Use your ChatGPT plan".
  - Requests go to the public Responses API with the user-granted token. Users can see usage and set **per-app weekly caps** in ChatGPT Settings → Usage, and can disconnect apps.
  - **Official Codex app-server recipe** (`/siwc/token-sharing-open-source/codex-app-server`): pass the SIWC `access_token` as `ACCESS_TOKEN` and start `codex app-server --listen stdio:// -c model_provider="openai_chatgpt_plan" … env_key="ACCESS_TOKEN" wire_api="responses" requires_openai_auth=false supports_websockets=false`. "No separate Codex sign-in is required." Set `clientInfo.name/title/version` for attribution.
  - **Eligibility:** "At launch, ChatGPT plan usage is available to open-source projects, personal projects that run locally, and selected private apps." "If you're building a paid or remotely hosted app, join the waitlist." Only Plus and Pro subscribers are eligible.
  - **Preview limits:** Responses API restrictions (`store:false`, `stream:true`, no hosted tools or `tool_search`, no audio/video input). Images and files are OK if the model accepts them. Local MCP tools through app-server are OK.
- **Spawning the user's own `codex exec` / app-server with Codex-managed ChatGPT login:** no explicit permission **or** prohibition was found.
  - The docs recommend API keys for programmatic use and position SIWC as the sanctioned third-party path.
  - An OpenAI maintainer (codex discussion #8338, 2025-12-19) only pointed to Apache-2.0 and the Terms of Use, and did not answer the subscription question.
  - **UNVERIFIED gray zone.** It is a weaker position than Claude's because a sanctioned alternative (SIWC) exists.

| Mode | Status |
|---|---|
| A. User runs Codex (CLI/IDE/ChatGPT desktop app), which connects to AeroDirector MCP | ✅ Ordinary use. Baseline. |
| B1. **SIWC + Codex app-server (or direct Responses API)** inside AeroDirector | ✅ Officially supported, **if AeroDirector qualifies** (open-source or local-personal, or accepted from the waitlist). **Open question for the owner: license and commercial model.** |
| B2. Spawn the user's installed `codex exec --json` / `app-server` with their existing ChatGPT login | ⚠️ Gray (UNVERIFIED). Opt-in and experimental. Ask OpenAI. |
| C. Read `~/.codex/auth.json`, or pass its tokens to `chatgptAuthTokens` | ❌ Prohibited (token extraction, brief §27). |
| D. User OpenAI API key | ✅ Sanctioned. |

### 2.6 Windows support (VERIFIED, https://developers.openai.com/codex/windows)

- **Native support:** Codex runs natively on Windows (CLI, IDE and ChatGPT desktop app) with a **native Windows sandbox**. `elevated` is preferred: it uses sandbox users and firewall rules and needs admin approval. `unelevated` is the fallback: a restricted token plus ACLs.
- **Requirements:** Windows 11 is recommended. Windows 10 1809+ is "best effort". `winget` is expected.
- **When to use WSL:** WSL is recommended only for Linux tooling or for workflows that already live in WSL.
- **Local note:** this machine has two Windows Codex installs (standalone `codex.exe` 0.159.0 first on PATH, plus an npm shim). Detection must list all candidates and let the user pick.

---

## 3. MCP specification and SDKs

### 3.1 Current version (VERIFIED)

- **Latest revision: `2026-07-28`** (https://modelcontextprotocol.io/specification/2026-07-28/changelog; `LATEST_PROTOCOL_VERSION = "2026-07-28"` in `schema/2026-07-28/schema.ts`). The previous revision is `2025-11-25`.
- **Major changes:**
  - Statelessness: the `initialize` handshake is gone, and each request carries its version and capabilities in `_meta`. A new `server/discover` RPC is mandatory for servers.
  - Sessions and `Mcp-Session-Id` are removed from Streamable HTTP. Cross-call state goes into explicit server-minted handles passed as tool args.
  - `subscriptions/listen` replaces GET/SSE and resources/subscribe.
  - **Multi Round-Trip Requests (MRTR)** replace server-initiated requests (elicitation, sampling, roots): the server returns `resultType:"input_required"` and the client retries with `inputResponses`.
  - Tasks moved to an extension (`io.modelcontextprotocol/tasks`).
  - `inputSchema`/`outputSchema` can use full JSON Schema 2020-12.
  - **Deprecated:** Roots, Sampling, Logging, HTTP+SSE transport, and DCR (CIMD is preferred).
- **Design consequences for AeroDirector:**
  - The tool API should be **stateless and handle-based** (`project_id`, `revision_id`, `job_id`). The brief already wants this ("AeroDirector itself must remain the source of truth").
  - Do not rely on sampling or roots.

### 3.2 Features relevant to AeroDirector (VERIFIED from the 2026-07-28 spec pages and schema)

| Feature | Spec | Use in AeroDirector |
|---|---|---|
| Transports | stdio (newline-delimited JSON-RPC on stdin/stdout of a **client-launched subprocess**). Streamable HTTP (POST to one endpoint, JSON or request-scoped SSE reply). Custom transports over byte streams "SHOULD reuse the stdio framing". | Use the stdio shim (§3.4). The named-pipe relay reuses the stdio framing, which complies with the spec. |
| Localhost HTTP security | Servers "**MUST** validate the `Origin` header" (403 if invalid), "**SHOULD** bind only to localhost (127.0.0.1)", and "**SHOULD** implement proper authentication". Authorization is OPTIONAL. stdio servers "SHOULD NOT" use the OAuth spec and get credentials from the environment instead. | If HTTP is offered, use 127.0.0.1, a random port, a per-install bearer token, Origin checks and Host checks. OAuth is overkill for loopback. |
| Tool annotations | `ToolAnnotations { title, readOnlyHint, destructiveHint, idempotentHint, openWorldHint }`. Clients "MUST consider tool annotations to be untrusted unless they come from trusted servers". | Set `readOnlyHint` on all `*.get`/`list`/`search`/`preview.*`. Set `destructiveHint` on `revision.restore`, `timeline.remove_clip` and `render.final`. **Enforce safety server-side regardless.** |
| Structured output | `outputSchema` plus `structuredContent` (any JSON value). | Return typed results such as timeline diffs and job status. Also return a short text summary for clients that ignore `structuredContent`. |
| Content types | text, **image** (base64 + mimeType), audio, `resource_link`, embedded resource. | Contact sheets as `image` (JPEG/WebP, size-capped) plus a `resource_link` fallback. |
| Elicitation | form mode (no secrets) and URL mode. Delivered via MRTR in 2026-07-28. | Optional. **Do not rely on it** for the brief §45 confirmations, because headless clients cancel it (§1.3). Confirm inside AeroDirector's own UI instead (§5). |
| Resources | URI-addressed read-only context. | `aerodirector://project/<id>/timeline`, `…/analysis`. Claude Code supports @-mentions of resources. Codex support for resources: UNVERIFIED. |
| Tasks extension | Long-running work, polled with `tasks/get`. | Use it for render and proxy generation **plus** our own `job.status` tool, because client support varies (UNVERIFIED for both CLIs). |

### 3.3 SDKs (VERIFIED)

- **Rust `rmcp`** (official, https://github.com/modelcontextprotocol/rust-sdk) is **Tier 1** on https://modelcontextprotocol.io/docs/sdk. crates.io shows **3.5.0** released 2026-09-28, with roughly 32 M downloads and frequent releases (3.1.2 on 2026-08-07, 3.5.0 on 2026-09-28).
  - Its README says it "implements the stable MCP **2026-07-28** specification while remaining fully compatible with **2025-11-25** and earlier". `ProtocolVersion::LATEST = V_2026_07_28` and `LATEST_WITH_INITIALIZE = V_2025_11_25`.
  - Features include `server`, `macros`, `transport-io`/`transport-async-rw` (stdio or any AsyncRead/Write, so it can serve a named pipe), `transport-streamable-http-server` (+ `-session`), `elicitation`, `auth` and `schemars`.
- **TypeScript SDK** is Tier 1. v1 is `@modelcontextprotocol/sdk@1.32.1` (2026-10-05). v2 is the split packages `@modelcontextprotocol/server|client@2.3.1`, which Claude Code's v2 runtime uses.
- **Recommendation:** use **rmcp inside the Rust core**. The TS SDK is only relevant if we want a Node shim, and we don't.

### 3.4 Transport recommendation for a Tauri app

| Option | Pros | Cons |
|---|---|---|
| **(1) stdio shim `aerodirector-mcp.exe` → Windows named pipe → running app (rmcp server in-process)** | Universal client support (stdio is the default in both CLIs). No TCP port, so no DNS-rebinding, Origin or token handling. Pipe ACL restricted to the current user SID plus `PIPE_REJECT_REMOTE_CLIENTS`. **Works from WSL in any networking mode**, because WSL launches Windows exes via interop with piped stdio (VERIFIED, below). A stable setup command (no dynamic port). The shim can report "AeroDirector not running" or optionally launch the app. | An extra small binary must be signed and shipped. The shim lifecycle is one process per client session (fine). Need to verify Codex/Claude behaviour when the shim starts before the app does. |
| (2) In-process Streamable HTTP on `127.0.0.1:<random>` | No shim. A good fit for "MCP connected" health checks. | **Not reachable from WSL in NAT mode** (VERIFIED, below). Needs `networkingMode=mirrored` (Windows 11 22H2+) or binding to the vEthernet/0.0.0.0 interface (a LAN exposure risk). Needs a token, Origin and Host validation. The port changes on each start unless pinned. Any local process from any user could connect without auth. |

**Recommendation:**
- Implement the MCP server **once** in the Rust core with rmcp, on top of the same command layer the UI uses (brief §24).
- Expose it through **(1) the stdio shim and named pipe as the default and only "Copy MCP setup command" path**.
- Offer (2) loopback HTTP as an **opt-in advanced setting** (off by default), for clients that only speak HTTP or for mirrored-mode WSL users.
- The rmcp server core is transport-agnostic, so both are thin adapters.

Evidence for the WSL claims (VERIFIED on this machine, NAT mode):
- A PowerShell `TcpListener` on Windows `127.0.0.1:47811` gave `WSL->127.0.0.1 FAIL` and `WSL->gateway(172.23.208.1) FAIL` (connection refused).
- Microsoft docs (https://learn.microsoft.com/en-us/windows/wsl/networking): in NAT mode, reaching Windows servers from Linux requires the host IP *and* the server accepting LAN connections ("you may need to bind your application to `0.0.0.0`"). Mirrored mode ("Windows 11 22H2 and higher", `.wslconfig [wsl2] networkingMode=mirrored`) allows `127.0.0.1` (IPv4 only). Windows→WSL `localhost` works in NAT mode.
- stdio through interop: `echo '{"jsonrpc":"2.0","id":1}' | /mnt/c/Windows/System32/findstr.exe jsonrpc` echoed the line back with exit 0, so stdin/stdout piping across the WSL→Windows boundary works. A full MCP session through the shim from WSL `claude`/`codex` is **UNVERIFIED** (spike S2).

Implementation notes (UNVERIFIED, to confirm in the spike):
- Use tokio's `tokio::net::windows::named_pipe` for the pipe server, a per-user pipe name (for example `\\.\pipe\AeroDirector.<user-SID>.mcp`), a DACL for the owner SID only, and `PIPE_REJECT_REMOTE_CLIENTS`.
- The shim is a dumb byte relay. It passes `--client claude|codex --env windows|wsl:<distro> --session <id>` so the app can attribute actions (Agent Activity, brief §31) and map paths.

---

## 4. WSL ↔ Windows bridge

### 4.1 Launching WSL-installed CLIs from the Windows app (VERIFIED)

- **The bare form fails:** `wsl.exe -e claude --version` returned `execvpe(claude) failed: No such file or directory`. `~/.local/bin` is added to PATH only by the login shell.
- **Absolute path works:** `wsl.exe -e /home/<user>/.local/bin/claude --version` returned `2.1.289 (Claude Code)`.
- **Login shell works:** `wsl.exe --exec bash -lc "command -v claude codex; codex --version"` printed the paths and `codex-cli 0.160.0`.
- **Recommended pattern:**
  - Discover once with `wsl.exe -d <distro> --exec bash -lc 'command -v claude; command -v codex'` and cache the absolute paths.
  - Then launch with an **argument array** (no shell string, brief §46): `wsl.exe -d <distro> --cd <linux-cwd> --exec <abs-path> -p --input-format stream-json --output-format stream-json …`.
  - Send prompts over **stdin** (`stream-json`) rather than argv, to avoid quoting and length problems across `wsl.exe`.
  - The `--cd` and the `--exec` flags are documented `wsl.exe` options (the exact `--cd` behaviour combined with `--exec` is UNVERIFIED; S3).
- **Inside WSL:** the CLI uses the **WSL** credential store and config (`/home/<u>/.claude`, `~/.codex`). The MCP registration must be done inside WSL, using the `/mnt/c/...` path to the shim.

### 4.2 Path translation (VERIFIED)

- `wslpath -w /mnt/c/Users/<user>/Videos` gives `C:\Users\<user>\Videos`.
- `wslpath -w /home/<user>` gives `\\wsl.localhost\Ubuntu\home\<user>`.
- `wsl.exe -e wslpath -u C:\Users\<user>\Videos` gives `/mnt/c/Users/<user>/Videos`.

Recommendation (brief §29):
- Build one `PathMapper` keyed by `ExecEnv { Windows | Wsl{distro} }`.
  - Drive-letter paths map purely as `X:\a\b` ↔ `/mnt/x/a/b`. Respect `automount.root` from `/etc/wsl.conf` (UNVERIFIED whether it is customised; read it once).
  - `\\wsl.localhost\<distro>\…` ↔ native Linux paths.
  - Fall back to calling `wslpath` for edge cases.
- MCP tools should prefer **IDs over paths** (`media_id`, `project_id`). Where a path must cross, the server should return the path for the **calling client's env** (known from the shim's `--env` arg), and validate incoming paths against allowed roots after mapping. That blocks path traversal (brief §46).

### 4.3 How WSL clients reach the MCP server

- **Default:** WSL `claude`/`codex` launch `/mnt/c/.../aerodirector-mcp.exe` (stdio via interop), which talks to the named pipe on Windows. This is independent of NAT or mirrored mode.
  - Requirement: WSL interop must be enabled. It is the default (`[interop] enabled=true`); detect and report it if disabled.
- **HTTP alternative:** only with mirrored networking (`http://127.0.0.1:<port>/mcp`), or NAT plus a bind to the WSL vEthernet IP plus a firewall rule. **Not recommended.**

---

## 5. Recommendation

### 5.1 Architecture

1. **MCP server:**
   - Use **rmcp (Tier 1, 2026-07-28 + 2025-11-25)** in-process in the Rust core, on the shared command layer (UI and AI both use it).
   - Keep tools stateless and handle-based, with JSON-Schema I/O plus `structuredContent` plus a text summary.
   - Annotate tools with `readOnlyHint`/`destructiveHint`.
   - Set `_meta["anthropic/requiresUserInteraction"]=true` on `render.final` and similar tools.
   - Write the server `instructions` field (≤512 chars of key guidance first).
2. **Transport:**
   - **`aerodirector-mcp.exe` stdio shim → per-user named pipe** is the default for both CLIs on Windows and WSL.
   - Loopback Streamable HTTP with token, Origin and Host checks is opt-in.
3. **Long operations** (proxy generation, analysis, render) return `job_id` immediately, with `job.status` and `job.cancel` tools. Codex's default `tool_timeout_sec` is 60 s, and Claude's HTTP idle timeout is 5 min.
4. **Human control (brief §45):**
   - Enforce it in AeroDirector, not in the client.
   - Mutations create revisions.
   - `render.final` from an agent returns `status:"awaiting_user_confirmation"` and raises an in-app dialog, unless "trusted mode" is on.
   - This works for every client, including headless ones where elicitation is cancelled.
5. **Images:** `media.get_contact_sheet` returns `image` content (JPEG/WebP, capped around 1–1.5 MP) plus a `resource_link`. This works in Claude Code (VERIFIED). For Codex it needs a spike.
6. **`AgentProvider` adapters (brief §51):**
   - **External-client mode (A), the default for both providers:** settings show install/auth/MCP status and a "Copy MCP setup command" button per env:
     - `claude mcp add --scope user aerodirector -- "<shim>"`
     - `codex mcp add aerodirector -- "<shim>"`
     - and the `/mnt/c/...` variants for WSL.
   - **ClaudeCodeProvider in-app mode (B), opt-in and experimental:** spawn the user's unmodified `claude` (native or via `wsl.exe --exec <abspath>`).
     - Flags: `-p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config --mcp-config '<json → shim --session X>' --tools "" --allowedTools "mcp__aerodirector__*" --permission-mode dontAsk`, plus optionally `--permission-prompt-tool mcp__aerodirector__approve`, `--session-id <uuid>` and `--resume`.
     - Run in an AeroDirector-owned cwd. **Never use `--bare`.** **Never set `ANTHROPIC_API_KEY`.**
     - Gate this mode behind written confirmation from Anthropic.
   - **CodexProvider in-app mode:**
     - **Preferred (if eligible):** SIWC plus `codex app-server` (the official recipe), with UI for "Using ChatGPT plan" and "Manage usage".
     - **Fallback:** spawn the user's `codex app-server` / `codex exec --json` with their own login (gray, opt-in). Use `-C <owned dir> --skip-git-repo-check -s read-only -a never -c mcp_servers.aerodirector.command="<shim>" -c mcp_servers.aerodirector.required=true`, plus `codex exec resume <thread_id>`.
   - **API-key providers (D)** are the fully sanctioned in-app fallback.
7. **Sessions (brief §52):**
   - Persist the mapping `{project_id → provider, env, session/thread id}`. Claude: `session_id` from `json`/`init`. Codex: `thread.started.thread_id`.
   - Resume when possible, but re-ground each turn through tools (AeroDirector is the source of truth).
8. **Failover (brief §53):**
   - Claude: map `system/api_retry.error ∈ {rate_limit, billing_error, authentication_failed}` and non-zero exits.
   - Codex: map `turn.failed`/`error` and app-server `account/rateLimits/read`.
   - Then offer retry, switching provider, or continuing manually. Edits are already committed as revisions.

### 5.2 Risk list

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | **Anthropic policy on third-party apps driving subscription-authenticated `claude -p`** is ambiguous and changed four times in 2026 (Jan, Feb, Apr, May/Jun). | High | Mode A is the default. B is opt-in and experimental, can be disabled by a feature flag, and needs written confirmation before GA. Never touch credentials. Follow the naming rules. |
| R2 | `--bare` becomes the default for `-p` ("future release"), which would make `-p` API-key-only. | High | Feature-detect at runtime via the `system/init.capabilities`/auth error. Fall back to mode A. Watch the changelog. |
| R3 | OpenAI SIWC eligibility: plan usage is limited to OSS/local-personal/selected apps. A paid closed-source AeroDirector needs the waitlist. | High (product/legal) | Owner decision on license. Apply to the waitlist early. Mode A always works. |
| R4 | Spawning the user's `codex` with ChatGPT login is not explicitly sanctioned. | Medium | Prefer SIWC. Otherwise opt-in only. |
| R5 | MCP spec churn (2026-07-28 is stateless; clients are mid-migration with v1/v2 runtimes). | Medium | rmcp supports both revisions. Run conformance tests against both CLIs in CI. |
| R6 | Codex support for image content, resources, annotations and Tasks is unverified. | Medium | Spike S6. Text/`resource_link` fallbacks. Our own `job.*` tools. |
| R7 | `-p` executes repo hooks and `.mcp.json` from the cwd without a trust prompt. | Medium (security) | Use an app-owned empty cwd plus `--strict-mcp-config` and `--tools ""` (or `--restricted`). |
| R8 | WSL NAT mode blocks loopback HTTP from WSL to Windows. | Medium | Use the stdio shim and named pipe (default). |
| R9 | Multiple installs and version skew (WSL 2.1.289 vs Windows 2.1.286; two Windows Codex binaries). | Low/Med | Enumerate all candidates per env. Show versions. Let the user choose. Feature-detect flags from `--help`/`init`. |
| R10 | Tool timeouts (Codex 60 s default) and output caps (Claude 25k tokens/50k chars). | Medium | Async jobs, pagination, compact JSON, capped images. |
| R11 | `ANTHROPIC_API_KEY` in the user environment silently switches to API billing. | Low/Med | Detect it and warn. Do not inherit it in spawned env unless the user chooses API mode. |
| R12 | `claude auth status` exposes email/org. | Low (privacy) | Parse only the needed fields. Never log the rest. |
| R13 | Untrusted annotations or a malicious client hitting the pipe/port. | Medium | Per-user pipe ACL, token on HTTP, server-side validation of every mutation, revisions, no shell tools (brief §25/46). |
| R14 | Native-Windows Claude Code has no sandbox, and Codex's elevated sandbox needs admin. | Low (we restrict tools anyway) | Use `--tools ""` / `-s read-only`. The agent only gets AeroDirector tools. |

### 5.3 Spike checklist (Phase 0)

- **S1. Auth detection matrix:** capture `claude auth status --json` and `codex login status` output and exit codes when logged in, logged out, using an API key, and expired. Do this on native Windows and in WSL. Confirm no credential files are read.
- **S2. Shim end-to-end:**
  - Build a minimal rmcp server in a Tauri-like process, a named-pipe listener, and `aerodirector-mcp.exe`.
  - Register it via `claude mcp add` and `codex mcp add` from **both** Windows and WSL.
  - Verify tools/list, a mutation, an image result, and the behaviour when the app is not running.
  - Verify protocol negotiation for both 2025-11-25 and 2026-07-28 (`MCP_SDK_GENERATION=v1|v2`).
- **S3. WSL launch:** `wsl.exe -d <distro> --cd … --exec <abs> …` with stream-json over stdin/stdout. Cover Unicode paths and spaces, and `PathMapper` round-trips, including `\\wsl.localhost`.
- **S4. Cancellation on Windows:** how to deliver SIGINT-equivalent and terminate cleanly for native `claude.exe`/`codex.exe` and through `wsl.exe`. Check exit codes and partial-turn handling.
- **S5. Locked-down Claude bridge:** check that `--tools "" --strict-mcp-config --allowedTools mcp__aerodirector__* --permission-mode dontAsk` (and `--restricted`) leaves only our tools. Test `--permission-prompt-tool` for in-app approval, plus session resume and the `api_retry` events.
- **S6. Codex capability probe:** check image content in tool results, `readOnlyHint` with `default_tools_approval_mode="writes"`, resources, structuredContent, `tool_timeout_sec` with a long job, MCP approvals in `exec` (non-interactive) vs app-server, and the `-c mcp_servers.*` override.
- **S7. Codex app-server bridge:** `initialize` → `thread/start` → `turn/start` with the MCP shim, approvals routed to our UI, `account/rateLimits/read`, and `thread/resume`. If AeroDirector is eligible, also run the SIWC recipe end to end (needs the license decision).
- **S8. Loopback HTTP (opt-in path):** rmcp Streamable HTTP with bearer, Origin and Host validation. Test with both CLIs on Windows, and from WSL with mirrored mode.
- **S9. Policy confirmation:** written questions to Anthropic (mode B: spawning the user's unmodified `claude -p` from a desktop app) and to OpenAI (SIWC eligibility, and spawning the user's `codex`). Record the answers in an ADR.

### 5.4 Open questions for the owner

1. Will AeroDirector be open-source, free/local-personal, or paid closed-source? This decides SIWC eligibility (R3).
2. Is "mode A only" acceptable for the MVP? MVP criteria 15–17 are satisfiable with mode A alone. In-app chat could ship first on API-key and SIWC providers.

---

## Sources

- Claude Code:
  - https://code.claude.com/docs/en/legal-and-compliance
  - https://code.claude.com/docs/en/headless
  - https://code.claude.com/docs/en/mcp
  - https://code.claude.com/docs/en/authentication
  - https://code.claude.com/docs/en/setup
  - https://code.claude.com/docs/en/cli-reference
  - https://code.claude.com/docs/en/permissions
  - https://code.claude.com/docs/en/agent-sdk/overview
  - https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan
- Codex:
  - https://developers.openai.com/codex/auth
  - https://developers.openai.com/codex/noninteractive
  - https://developers.openai.com/codex/mcp
  - https://developers.openai.com/codex/windows
  - https://developers.openai.com/codex/app-server
  - https://developers.openai.com/codex/cli/reference
  - https://developers.openai.com/codex/sdk
  - https://github.com/openai/codex/discussions/8338
- Sign in with ChatGPT:
  - https://developers.openai.com/siwc
  - https://developers.openai.com/siwc/quickstart
  - https://developers.openai.com/siwc/token-sharing-open-source
  - https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server
  - https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
  - https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt
  - https://learn.chatgpt.com/docs/sign-in-with-chatgpt
- MCP:
  - https://modelcontextprotocol.io/specification/2026-07-28/changelog
  - …/basic/transports
  - …/basic/transports/streamable-http
  - …/basic/authorization
  - …/server/tools
  - …/client/elicitation
  - https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/main/schema/2026-07-28/schema.ts
  - https://modelcontextprotocol.io/docs/sdk
  - https://github.com/modelcontextprotocol/rust-sdk (README)
  - https://crates.io/crates/rmcp
  - npm `@modelcontextprotocol/sdk`, `@modelcontextprotocol/server`
- WSL: https://learn.microsoft.com/en-us/windows/wsl/networking
- Secondary (UNVERIFIED, timeline only):
  - https://venturebeat.com/technology/anthropic-reinstates-openclaw-and-third-party-agent-usage-on-claude-subscriptions-with-a-catch
  - https://zed.dev/blog/anthropic-subscription-changes
  - https://github.com/JetBrains/thinkrail/issues/437
  - https://the-decoder.com/anthropic-backs-off-unpopular-billing-overhaul-as-price-war-with-openai-looms/
- Local evidence: the `--help` outputs of `claude` 2.1.289 and `codex` 0.160.0 (WSL), version/auth commands on WSL and Windows, the NAT loopback test, the interop stdio test, and the `wsl.exe` launch tests (all run 2026-10-05).
