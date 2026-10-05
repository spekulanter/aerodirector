# AeroDirector: Codex, Claude Code, Windows and WSL bridge research

**Research date:** 2026-10-05, Europe/Bratislava. **Purpose:** read-only Phase 0 research, independent second lens. No implementation, installation, authentication change, MCP registration, inference request, commit or push was performed. The only intentionally written artifact is this report.

**Acceptance context — VERIFIED (local brief):** `Hlavny Prompt.txt:1249–1430` requires supported subscription-authenticated local CLI workflows, external MCP fallback, and a centralized Windows/WSL abstraction. `Hlavny Prompt.txt:2043–2107` requires provider independence, resumable sessions where supported, and failover without losing project state. Product code must not read subscription credential files, extract tokens, scrape cookies, or emulate private APIs.

## Evidence conventions and source snapshot

- **VERIFIED (command):** observed on this machine; does not mean a model turn or future implementation was tested.
- **VERIFIED (source):** stated in the linked primary documentation or pinned vendor source. A documented interface can still be experimental.
- **UNVERIFIED — proposal/inference:** architectural judgment or behavior requiring implementation tests, not a claimed product capability.
- **UNVERIFIED — unresolved:** official sources or permitted probes do not establish the answer.

**VERIFIED (source retrieval):** requested `developers.openai.com/codex/...` URLs currently redirect to corresponding `learn.chatgpt.com/docs/...` pages. This report links the actual supporting pages. Sources were fetched on the research date. GitHub source details below are pinned to Codex `rust-v0.160.0`, commit `a956835d020762cb2b570053af06f643a11c0ecc` (2026-10-01). The installed native Windows binary is older; do not silently apply the Linux version's entire schema to it. GitHub main was `823ea830c0fd418b09ff02d36cad9a1fff66465b` when checked, but is not the runtime contract.

## 1. Decisions for Phase 0

| Decision | Status and rationale |
|---|---|
| External Claude/Codex → AeroDirector MCP is the baseline | **VERIFIED (sources/brief):** both CLIs publish MCP client configuration; satisfies the brief's fallback without handling provider tokens. [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Claude MCP](https://code.claude.com/docs/en/mcp). |
| Prefer native Windows CLI execution for a Windows editor | **UNVERIFIED — proposal:** fewer path, transport and process-lifecycle boundaries. Offer explicit WSL selection for users whose CLI/auth/session already lives there. Both environments exist here. |
| Use `codex exec --json` for the first in-app Codex bridge | **VERIFIED (command/source):** published non-interactive interface reuses CLI authentication and supports resumable sessions. **UNVERIFIED — proposal:** initial integration with preconfigured permissions, rather than promising interactive approval RPCs through exec. [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode). |
| Retain an optional Codex app-server adapter in the plan | **VERIFIED (source):** recommended for deep integrations, but the guide also calls the command/WebSocket transport experimental and unsupported for production; see §6.1 for context. **UNVERIFIED — unresolved:** production support for this adapter. [App-server](https://learn.chatgpt.com/docs/app-server#connect-a-remote-code-mode-host). |
| Default external MCP transport: Windows stdio shim | **UNVERIFIED — proposal:** ship a small Windows executable which speaks MCP on stdin/stdout and reaches the running editor through native IPC. WSL runs that Windows executable through documented interop. This avoids a NAT host-IP dependency. |
| Also support Streamable HTTP on Windows `127.0.0.1` with an editor-issued token | **VERIFIED (commands):** both clients accept HTTP MCP authentication. **UNVERIFIED — proposal:** use for native clients and WSL mirrored mode after a reachability test; do not assume it works from WSL NAT. |
| AeroDirector owns revisions, tool validation and cancellation | **UNVERIFIED — proposal implementing brief:** CLI sandbox/approval policy is not the editor's revision transaction or authorization layer. Keep edits durable when a provider crashes, is cancelled or reaches a limit. |

## 2. Machine findings

### 2.1 Installed CLI candidates

**VERIFIED (commands):** Python `shutil.which`, resolved symlinks, `file`, PowerShell `Get-Command ... -All`, and each binary's `--version` produced:

| Environment | Candidate | Version | Notes |
|---|---|---|---|
| WSL Linux | `/home/<user>/.local/bin/codex` | `codex-cli 0.160.0` | Resolves to `/home/<user>/.codex/packages/standalone/releases/0.160.0-x86_64-unknown-linux-musl/bin/codex`; ELF executable. |
| WSL Linux | `/home/<user>/.local/bin/claude` | `2.1.289 (Claude Code)` | Resolves to `/home/<user>/.local/share/claude/versions/2.1.289`; ELF executable. |
| Windows native, first PowerShell match | `C:\Users\<user>\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe` | `codex-cli 0.159.0` | Preferred over the older npm shim in the observed Windows PATH. |
| Windows npm alternative | `C:\Users\<user>\AppData\Roaming\npm\codex.cmd` | `codex-cli 0.157.0` | `codex.ps1` and extensionless `codex` also exist in this directory. Version obtained by invoking this specific `.cmd`. |
| Windows native | `C:\Users\<user>\.local\bin\claude.exe` | `2.1.286 (Claude Code)` | Native executable, distinct from Linux installation. |

**VERIFIED (command):** `C:\Users\<user>\.local\bin\codex.exe` and `%APPDATA%\npm\claude.cmd` were absent. This is a targeted discovery result, not an exhaustive disk inventory.

**VERIFIED (commands):** Linux `node` was not on the probe PATH. `npm` resolved to `/mnt/c/Program Files/nodejs/npm`, reporting `11.16.0`. Windows `node.exe` and npm candidates existed in `C:\Program Files\nodejs` and a Hermes-managed directory. The detected Linux agents are standalone executables; finding Windows npm in a WSL PATH does not establish a Linux npm installation.

### 2.2 Authentication, without reading credential files

| Probe | Observed result | Classification |
|---|---|---|
| WSL `codex login status` | Exit `0`; stderr identifies ChatGPT login | **VERIFIED (command):** ChatGPT-authenticated CLI state detected. |
| Native `codex.exe login status` | Exit `0`; identifies ChatGPT login | **VERIFIED (command):** native CLI also has ChatGPT-authenticated state. |
| WSL `claude auth status` | Exit `0`; selected JSON: `loggedIn=true`, `authMethod=claude.ai`, `apiProvider=firstParty`, `subscriptionType=pro` | **VERIFIED (command):** Claude subscription login state detected. |
| Native `claude.exe auth status` | Same selected fields; exit `0` | **VERIFIED (command):** native Claude subscription login state detected. |

**VERIFIED (command):** Claude reported config directories `/home/<user>/.claude` and `C:\Users\<user>\.claude` respectively. Account identifiers and emails were suppressed from probe output. No `auth.json`, Claude credential file, token value or keychain entry was read by the researcher.

**UNVERIFIED — unresolved:** current inference entitlement, token validity against the service, quota, model availability, actual MCP connection and editor integration. Status success is not a successful inference turn. No billable/subscription-consuming connection test was run.

### 2.3 WSL and Windows

**VERIFIED (commands):**

| Probe | Result |
|---|---|
| `wsl.exe --list --verbose` | Default and only listed distro: `Ubuntu`, `Running`, WSL `2` |
| `wsl.exe --version` | WSL `3.0.1.0`; kernel `6.18.40.1-1`; Windows build `10.0.26300.9550` |
| Linux `uname -r` | `6.18.40.1-microsoft-standard-WSL2` |
| `/etc/os-release` | Ubuntu `26.04.1 LTS`, Resolute Raccoon |
| `wslinfo --networking-mode` | `nat`, exit `0` |
| `%USERPROFILE%\.wslconfig` existence, checked from both OS sides | `C:\Users\<user>\.wslconfig` absent |
| `/etc/wsl.conf` | `systemd=true`; default user `<user>` |
| `ip route show default` | Default gateway `172.23.208.1`, interface `eth0` |
| `/proc/sys/fs/binfmt_misc/WSLInterop` | Enabled, interpreter `/init` |
| `WSL_DISTRO_NAME` in this tool environment | Unset; do not use absence to conclude “not in WSL” |

**VERIFIED (commands):** both launch directions work for version probes:

```text
wsl.exe -d Ubuntu -e /home/<user>/.local/bin/codex --version
wsl.exe -d Ubuntu -e /home/<user>/.local/bin/claude --version
/mnt/c/Users/<user>/AppData/Local/Programs/OpenAI/Codex/bin/codex.exe --version
/mnt/c/Users/<user>/.local/bin/claude.exe --version
```

**UNVERIFIED — unresolved:** a production stdio shim's streaming performance, MCP interoperability, firewall behavior, networking round trip and Linux process cleanup. Version probes establish invocation only.

## 3. Codex installation and Windows status

**VERIFIED (source):** current official installation choices include Windows standalone PowerShell installer, Linux/macOS standalone installer, and npm. Homebrew is an additional macOS option. These are instructions for the eventual setup UI; none were executed:

```powershell
# Native Windows, official standalone installer
powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
# Alternative
npm install -g @openai/codex
```

```bash
# Inside the selected WSL2 distribution
curl -fsSL https://chatgpt.com/codex/install.sh | sh
```

[Official CLI installation](https://learn.chatgpt.com/docs/codex/cli#getting-started), [pinned repository README](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/README.md#installing-and-running-codex-cli).

**VERIFIED (source):** the current Windows guide recommends native Windows sandbox use by default, with `elevated` preferred and `unelevated` as a weaker fallback. It recommends Windows 11; recent Windows 10 is best effort. WSL2 remains an option for Linux workflows or native sandbox incompatibility. These docs do not support a blanket “Codex only works in WSL” claim. [Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox).

**VERIFIED (source):** current WSL guide says WSL1 support ended after Codex `0.114`; `0.115+` uses a Linux sandbox requiring WSL2. [WSL guide](https://learn.chatgpt.com/docs/windows/wsl).

**VERIFIED (source conflict):** pinned GitHub `docs/install.md:5` still describes Windows 11 through WSL2, while the same release's README provides a native Windows installer. Prefer the dedicated current Windows guide and observed binaries over that stale requirements row. [Install requirements](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/docs/install.md#L5).

**UNVERIFIED — proposal:** enumerate candidates and show environment + executable path + version. Do not silently switch a saved session from Linux `0.160.0` to native `0.159.0`, or from native Codex to npm `0.157.0`. Never install or update agents as a side effect of availability detection.

## 4. Codex authentication and subscription boundaries

### 4.1 Detect the authentication method

**VERIFIED (pinned source):** `codex login status` writes status to **stderr**, not structured stdout. Exit `0` covers several auth methods, including API key and ChatGPT. Exit `1` covers no stored auth, load/config failure and authentication-reading errors. ChatGPT variants print a distinct ChatGPT status; API key status includes a masked key fragment. Therefore exit `0` alone cannot mean “signed in with ChatGPT.” [CLI login implementation, lines 443–506](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/cli/src/login.rs#L443).

**VERIFIED (pinned source):** `codex login` browser success exits `0`; browser failure exits `1`. Device-code login has the same success/failure convention. `--with-api-key`, `--with-access-token`, and `--device-auth` appear in installed help, but AeroDirector's subscription bridge should direct the user to Codex-managed browser/device login rather than accepting tokens. [Browser flow](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/cli/src/login.rs#L172), [device flow](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/cli/src/login.rs#L318), [authentication docs](https://learn.chatgpt.com/docs/auth).

**UNVERIFIED — proposal:** bounded status subprocess; classify as `ChatGpt`, `ApiKey`, `Other`, `NotSignedIn`, or `ProbeFailed`. Match known messages for supported versions; unknown success output stays `Other/Unknown`. Suppress masked key fragments. Do not collapse every exit `1` into “not signed in.” Status does not inspect service quota or verify entitlement.

**VERIFIED (schema):** app-server `account/read` with `refreshToken:false` returns typed `account` information and `requiresOpenaiAuth`. `account.type=chatgpt` carries plan/account metadata without exposing a token. `requiresOpenaiAuth` describes the selected provider, not successful authentication. This is a better machine interface if the app-server support gate is resolved. [Account request](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/GetAccountParams.json), [account response](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/GetAccountResponse.json).

### 4.2 Can a third-party application drive ChatGPT-authenticated Codex?

**VERIFIED (official documentation):** OpenAI documents embedding via app-server; exec reuses saved CLI authentication. These provide a local integration mechanism without the host reading CLI tokens. [App-server](https://learn.chatgpt.com/docs/app-server), [non-interactive authentication](https://learn.chatgpt.com/docs/non-interactive-mode#authenticate-in-automation).

**UNVERIFIED — contractual/product scope:** those technical interfaces are not a blanket grant of commercial redistribution rights, an SLA, unlimited subscription use, or an endorsement of AeroDirector's exact non-coding workload. The precise licensing/business model of AeroDirector has not been specified. Do not advertise unsupported app-server production use as guaranteed.

**VERIFIED (separate official capability):** current Sign in with ChatGPT docs also publish an OAuth flow allowing eligible open-source/local apps to request ChatGPT plan usage for Responses API inference. Paid or remotely hosted apps are directed to an interest form. This is **distinct from reusing a user's installed Codex session** and requires app-owned registration/consent. [Plan-usage overview](https://developers.openai.com/siwc/token-sharing-open-source), [SIWC app-server setup](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server).

**UNVERIFIED — proposal:** keep this separate OAuth/API capability out of the Phase 0 CLI bridge. If pursued later, review eligibility independently and own only tokens issued to AeroDirector through that official flow; never copy Codex credentials. It is not necessary for external MCP.

**VERIFIED (important version conflict):** the `0.160.0` `LoginAccountParams` schema labels the `chatgptAuthTokens` variant unstable and for OpenAI internal use only, despite live app-server docs describing an external-token mode. Do not use this variant in AeroDirector. The separate SIWC guide instead configures a Responses provider using credentials issued to the app. [Pinned login schema](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/LoginAccountParams.json).

## 5. `codex exec`: installed contract and event handling

### 5.1 Flags verified against installed help

**VERIFIED (commands):** WSL `codex exec --help` and `codex exec resume --help` were read in full. Native Windows `0.159.0` help was also checked. The following shared features appeared:

| Interface | Meaning / implementation consequence |
|---|---|
| `exec [PROMPT]`, or `exec -` | Non-interactive task. `-` explicitly reads the prompt from stdin. Close stdin after writing a one-shot prompt. |
| `--json` | JSONL events on stdout. stderr remains diagnostics; never merge the streams. |
| `--output-schema <FILE>` | JSON Schema **file path** for the final response. Does not replace the JSONL event envelope. |
| `-s, --sandbox` | `read-only`, `workspace-write`, `danger-full-access`. This configures agent command execution permissions. |
| `-C, --cd <DIR>` | Agent working root in the process environment's path format. |
| `--skip-git-repo-check` | Enables non-Git workspaces, relevant to video projects. Does not turn off sandboxing. |
| `-i, --image <FILE>...` | Initial image attachment paths. Pass generated thumbnails/contact sheets as local images, not raw drone video. |
| `-c, --config <key=value>` | Per-invocation TOML overrides, including MCP configuration, without persistent registration. Values need TOML encoding in addition to argument serialization. |
| `-m, --model` | Model selection; capability/entitlement remains account-dependent. |
| `--ephemeral` | Suppresses persistent session files; incompatible with relying on later resume. |
| `--ignore-user-config` | Does not load the main user config; auth still uses `CODEX_HOME`. Do not erase the user's intended config by default. |
| `--ignore-rules` | Skips execpolicy rule loading; avoid as a routine bridge default. |
| `-o, --output-last-message <FILE>` | Optional final-message artifact, not needed if the host consumes the event stream. |
| `exec resume <SESSION_ID> [PROMPT]` | Continue a stored session by ID; current help also accepts thread names. Prefer the exact stored ID. |
| `exec resume --last` | Continues a recent session; risky for a multi-project editor. |

**VERIFIED (command/source):** image input is also available on `exec resume`. Several parent options, including sandbox/cwd, are absent from the resume subcommand's own help; put them before `resume`, or set OS cwd explicitly. `exec`'s generic stdin reading also permits prompt-plus-stdin context in these versions. [Exec CLI definition](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/exec/src/cli.rs#L15).

**VERIFIED (command/source):** this installed `exec --help` does **not** expose `--ask-for-approval/-a`. Top-level interactive help offers `on-request` and `never`; historic `on-failure`/`untrusted` values are not listed there. Exec's source defaults headless approval to `Never`, with special automatic-review handling. Do not copy old `codex exec --full-auto` examples or attach an interactive approval flag to exec without checking the selected version. [Headless default](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/exec/src/lib.rs#L571), [review handling](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/exec/src/lib.rs#L758).

**UNVERIFIED — proposal:** exec bridge uses an explicit `read-only` sandbox and an editor-managed MCP tool policy. Handle edits inside AeroDirector's tool contract. Never interpret approval `never` as disabling the sandbox or authorizing all tools. If a human approval channel is needed for Codex shell operations, exec JSONL alone is insufficient; use the external client, or app-server after its support gate.

### 5.2 JSONL schema, pinned to `0.160.0`

**VERIFIED (pinned source):** top-level events use `type`, with these payloads:

| Event type | Relevant payload |
|---|---|
| `thread.started` | `thread_id`: save for resume |
| `turn.started` | No additional required payload |
| `turn.completed` | `usage` |
| `turn.failed` | `error.message` |
| `item.started`, `item.updated`, `item.completed` | `item`, including `id` and a second `type` discriminator |
| `error` | `message` |

Usage fields include `input_tokens`, `cached_input_tokens`, `cache_write_input_tokens`, `output_tokens`, `reasoning_output_tokens`. Unknown future fields/events must not crash the host. [Exec event definitions, lines 8–93](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/exec/src/exec_events.rs#L8).

**VERIFIED (pinned source):** item types include `agent_message`, `reasoning`, `command_execution`, `file_change`, `mcp_tool_call`, `collab_tool_call`, `web_search`, `todo_list`, and `error`. Message/reasoning items carry `text`; command items carry `command`, `aggregated_output`, nullable `exit_code` and status; MCP items carry server/tool names, arguments, result/error and status. [Item definitions](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/exec/src/exec_events.rs#L96).

**VERIFIED (source/schema distinction):** exec items are coarser than app-server text-delta notifications. `--json` does not mean each line is final structured model output, or that every message is a token delta. A schema-constrained `agent_message.text` is itself a JSON **string** to parse and validate after completion.

**UNVERIFIED — proposal:** track item IDs, replace snapshots on updates, and derive activity from tool events. Require a terminal success event and successful process exit; EOF alone is not success. Treat a failed individual command/tool as activity requiring interpretation, rather than automatically treating the entire agent turn as failed. Validate final JSON against the app's schema before interpreting it as a plan.

### 5.3 Proposed launches, not executed

**UNVERIFIED — proposal, using verified flags:** argv arrays below illustrate shell-free launching. `-` prompts are written to stdin. Schema paths would be generated by the future application, not by this research.

```text
Native executable:
  codex.exe
argv:
  exec --json --color never --sandbox read-only
  -C C:\Users\<user>\Videos\Project --skip-git-repo-check
  --output-schema C:\Users\<user>\AppData\Local\AeroDirector\task.schema.json -

WSL executable:
  C:\Windows\System32\wsl.exe
argv:
  -d Ubuntu --cd /mnt/c/Users/<user>/Videos/Project
  -e /home/<user>/.local/bin/codex
  exec --json --color never --sandbox read-only
  -C /mnt/c/Users/<user>/Videos/Project --skip-git-repo-check
  --output-schema /mnt/c/Users/<user>/AppData/Local/AeroDirector/task.schema.json -

Resume (cwd/sandbox parent options stay before the subcommand):
  codex exec --sandbox read-only -C <agent-cwd> --json
  --skip-git-repo-check resume <saved-thread-id> -
```

**UNVERIFIED — unresolved:** actual agent/MCP calls through these launches and exact approval behavior under each user's config. An installed help check establishes syntax, not end-to-end behavior.

## 6. Codex app-server protocol: conditional rich integration

### 6.1 Interface, framing and support status

**VERIFIED (official docs + command):** this is the documented rich-client interface underlying the IDE extension. Default `--listen stdio://` is newline-framed, bidirectional JSON-RPC-like messaging with the `jsonrpc` version member omitted. It is not AeroDirector's MCP server. Installed help labels the command experimental; the live guide also explicitly states: “The app-server command and WebSocket transport are experimental and aren't supported for production workloads.” That statement occurs in the remote Code Mode host section; seek clarification rather than assuming an unqualified production guarantee for stdio. [App-server protocol and support wording](https://learn.chatgpt.com/docs/app-server#protocol).

**UNVERIFIED — proposal:** if adopted, use a dedicated child process over stdio, keep the experimental capability opt-in off unless a specifically needed method requires it, and pin supported versions. Do not make a WebSocket listener or shared daemon the initial embedding design. Generating version-specific schemas is published tooling, but was not run because it writes files.

### 6.2 Thread/turn lifecycle

**VERIFIED (version-pinned schemas):** initialize with `clientInfo` identifying the actual AeroDirector name/version; then acknowledge `initialized`. `thread/start` accepts cwd, approval policy, sandbox and config; `turn/start` accepts thread ID, input and optional `outputSchema`. `thread/resume` restores a stored conversation. [Initialization](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v1/InitializeParams.json), [thread start](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/ThreadStartParams.json), [turn start](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/TurnStartParams.json), [client method definitions](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/ClientRequest.json).

**UNVERIFIED — illustrative exchange:** requests are sequential; wait for each required response before the next dependent request. IDs below are placeholders; initialize responses may also be accompanied by notifications.

```jsonl
{"id":1,"method":"initialize","params":{"clientInfo":{"name":"aerodirector","title":"AeroDirector","version":"0.1.0"},"capabilities":{"experimentalApi":false}}}
{"method":"initialized","params":{}}
{"id":2,"method":"account/read","params":{"refreshToken":false}}
{"id":3,"method":"thread/start","params":{"cwd":"C:\\Users\\<user>\\Videos\\Project","approvalPolicy":"on-request","sandbox":"read-only"}}
{"id":4,"method":"turn/start","params":{"threadId":"<returned-thread-id>","input":[{"type":"text","text":"Find suitable orbit shots using AeroDirector tools."}]}}
{"id":5,"method":"turn/interrupt","params":{"threadId":"<returned-thread-id>","turnId":"<active-turn-id>"}}
```

**VERIFIED (schemas):** text input uses `{type:"text",text:...}`; local images use `{type:"localImage",path:...}` in the agent environment. Incremental message events use `item/agentMessage/delta` with `threadId`, `turnId`, `itemId`, `delta`. Other notifications include item and turn progress. Terminal `turn/completed` contains a turn whose status can be `completed`, `interrupted`, `failed`, or `inProgress` in the schema; accept only the appropriate terminal status as successful. [Inputs](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/TurnStartParams.json), [delta](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/AgentMessageDeltaNotification.json), [completion](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/TurnCompletedNotification.json).

### 6.3 Approvals and cancellation

**VERIFIED (schemas):** app-server sends **requests**, with IDs requiring replies, for `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `item/tool/requestUserInput`, and MCP elicitation. A parser that handles only notifications can deadlock an otherwise healthy turn. [Server requests](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/ServerRequest.json).

**VERIFIED (schemas):** command/file approval decisions include `accept`, `acceptForSession`, `decline`, `cancel`; command decisions can additionally carry rule amendments. `decline` rejects an operation while permitting the agent to continue; `cancel` also interrupts the turn. Reply to the **server's request ID**, for example `{"id":<server-id>,"result":{"decision":"decline"}}`. [Command approval](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/CommandExecutionRequestApprovalResponse.json), [file approval](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/FileChangeRequestApprovalResponse.json).

**VERIFIED (schema):** `turn/interrupt` requires both thread and turn IDs. Its acknowledgement is distinct from receiving the final turn status. [Interrupt](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/TurnInterruptParams.json).

**UNVERIFIED — proposal:** maintain a pending-RPC map and a separate queue for server requests. Route approvals to the UI; unsupported requests receive a controlled decline/error, never an automatic accept. On cancellation, reject new editor mutations for that task, signal the active turn, wait briefly for terminal state, then enforce process cleanup if needed. Editor rollback/undo is separate from cancelling inference.

### 6.4 Authentication and MCP inventory

**VERIFIED (schemas):** published account login types include Codex-managed `chatgpt` and `chatgptDeviceCode`. Prefer existing CLI auth; if login is needed, launch its own flow. The host need not touch subscription tokens. `account/read` supplies typed state. `mcpServerStatus/list` supports pagination, optional server/thread selection, and inventory detail selection. [Login types](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/LoginAccountParams.json), [MCP inventory request](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/ListMcpServerStatusParams.json), [inventory response](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/app-server-protocol/schema/json/v2/ListMcpServerStatusResponse.json).

**UNVERIFIED — proposal:** record authenticated, configured, reachable, tools-discovered and task-success states separately. A configured server entry is not proof that the editor is connected. Confirm a read-only AeroDirector identity/revision tool before accepting editing tasks.

## 7. Codex MCP configuration

**VERIFIED (installed commands):** `codex mcp` provides `list`, `get`, `add`, `remove`, `login`, `logout`. `mcp add` takes either `--url <URL>` for Streamable HTTP or `-- <COMMAND>...` for stdio. `--env KEY=VALUE` applies to stdio; `--bearer-token-env-var NAME` applies to HTTP. `mcp login` is for an MCP server's OAuth flow, separate from Codex ChatGPT login.

**VERIFIED (pinned source):** `[mcp_servers.<name>]` supports stdio `command`, `args`, `env`, `env_vars`, `cwd`; HTTP `url`, `bearer_token_env_var`, `http_headers`, `env_http_headers`. Tool allow/deny, required/enabled flags and approval settings are shared. Deny filtering follows allow filtering. HTTP entries cannot use stdio `env`/`env_vars`/`cwd`; bearer values must come from the CLI process environment. [MCP config types, lines 250–298](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/config/src/mcp_types.rs#L250), [transport validation](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/config/src/mcp_types.rs#L501), [transport fields](https://github.com/openai/codex/blob/a956835d020762cb2b570053af06f643a11c0ecc/codex-rs/config/src/mcp_types.rs#L624).

**VERIFIED (official docs):** user config defaults to `~/.codex/config.toml`; trusted project `.codex/config.toml` is supported. Startup timeout defaults to `10` seconds, tool timeout to `60` seconds. Per-invocation overrides are preferable for app-launched sessions needing temporary endpoints. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#configure-with-configtoml).

**UNVERIFIED — illustrative Windows stdio config:** the executable, flags and tool names below are future AeroDirector interface proposals, not existing binaries/tools.

```toml
[mcp_servers.aerodirector]
command = 'C:\Program Files\AeroDirector\aerodirector-mcp.exe'
args = ["--stdio"]
startup_timeout_sec = 15
tool_timeout_sec = 60
required = true
enabled_tools = ["project_get_state", "footage_search", "timeline_propose_edit"]
disabled_tools = ["project_delete"]
```

**UNVERIFIED — illustrative WSL stdio config:** same shim, path converted to the selected distro's mounted-drive syntax. The shim must use Windows-side paths internally.

```toml
[mcp_servers.aerodirector]
command = "/mnt/c/Program Files/AeroDirector/aerodirector-mcp.exe"
args = ["--stdio"]
startup_timeout_sec = 15
tool_timeout_sec = 60
required = true
```

**UNVERIFIED — illustrative HTTP config:** use the Windows loopback URL for native execution, or WSL mirrored mode after a probe. Supply the environment variable to the child at launch; the value is an AeroDirector token, not a provider credential.

```toml
[mcp_servers.aerodirector]
url = "http://127.0.0.1:43127/mcp"
bearer_token_env_var = "AERODIRECTOR_MCP_TOKEN"
startup_timeout_sec = 15
tool_timeout_sec = 60
required = true
```

**UNVERIFIED — proposed registration commands (not executed):** syntax is verified against installed help. Windows examples are PowerShell; WSL examples are Bash. Registration writes CLI configuration, so it belongs in a future explicit Configure action.

```powershell
codex mcp add aerodirector -- 'C:\Program Files\AeroDirector\aerodirector-mcp.exe' --stdio
codex mcp add aerodirector --url http://127.0.0.1:43127/mcp --bearer-token-env-var AERODIRECTOR_MCP_TOKEN
```

```bash
codex mcp add aerodirector -- '/mnt/c/Program Files/AeroDirector/aerodirector-mcp.exe' --stdio
# HTTP only after confirming mirrored-mode reachability, or using a supported relay
codex mcp add aerodirector --url http://127.0.0.1:43127/mcp --bearer-token-env-var AERODIRECTOR_MCP_TOKEN
```

**UNVERIFIED — proposal:** give render/export tools quick job-start responses plus status/cancel tools instead of keeping one MCP call open for many minutes. Configure longer per-tool/server timeouts only when warranted. Do not persist a per-session bearer token in TOML or a copyable setup command.

## 8. Claude Code counterpart and subscription boundary

**VERIFIED (official legal documentation):** products may run the unmodified Claude Code binary under Anthropic's stated commercial conditions. Each end user authenticates themselves, and usage is billed to them. Products may not remove built-in auth options, resell/intermediate usage, or collect Claude.ai credentials. The policy distinguishes this from developers offering their own Claude.ai login or routing a custom application's requests through subscription credentials. It explicitly preserves an end user's ability to sign into an unmodified Claude Code binary with their own subscription. **UNVERIFIED — unresolved:** compliance of AeroDirector's eventual packaging/business terms. [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#can-customers-offer-claude-code-in-their-products).

**VERIFIED (commands + docs):** `claude -p` is the published non-interactive interface. Installed help supports `--output-format stream-json`, `--verbose`, `--include-partial-messages`, `--json-schema`, `--resume`, `--mcp-config`, `--strict-mcp-config`, `--tools`, allow/deny tool flags, `--permission-mode` and `--permission-prompts`. Unlike Codex's schema **file** flag, Claude's `--json-schema` takes a schema string. [Claude programmatic use](https://code.claude.com/docs/en/headless).

**VERIFIED (source):** token streaming uses `--output-format stream-json --verbose --include-partial-messages`. Final output is a `result` message, distinct from intermediate stream events. Capture its session ID for resume and inspect errors/permission denials. [Streaming](https://code.claude.com/docs/en/headless#stream-responses).

**VERIFIED (command/source):** `claude auth status` supplies JSON and uses exit `0` when authenticated, `1` when not. The auth-method field distinguishes `claude.ai` from API and other modes. Use the selected CLI environment's status, not a credential file. [CLI auth reference](https://code.claude.com/docs/en/cli-reference#cli-commands).

**UNVERIFIED — proposed bounded task mode:** use OS working directory (Claude has no equivalent top-level `-C` in observed help), exact stored session ID for continuation, an app-supplied MCP config, and limited built-in tools. Current versions support `--permission-prompts none` to deny operations needing interactive answers; do not use bypass-permissions as a convenience. Permission handling for a richer bidirectional host needs its own validated contract; it is not established by one-shot `-p` help.

### 8.1 Stdio setup, Windows and WSL

**VERIFIED (installed `claude mcp add --help`):** `--transport stdio|http|sse`, `--scope local|user|project`, `--env`, and `--header` are available. User scope makes the entry available across projects. Commands below are **UNVERIFIED — proposed product setup**, not executed:

```powershell
claude mcp add --transport stdio --scope user aerodirector -- 'C:\Program Files\AeroDirector\aerodirector-mcp.exe' --stdio
```

```bash
claude mcp add --transport stdio --scope user aerodirector -- '/mnt/c/Program Files/AeroDirector/aerodirector-mcp.exe' --stdio
```

### 8.2 HTTP setup and temporary configuration

**VERIFIED (official source):** Claude MCP config supports `${VAR}` expansion in headers and URLs. Missing/empty credential variables need explicit handling; do not assume an empty header is a valid connection. [Environment expansion](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcpjson).

**UNVERIFIED — illustrative config for `--mcp-config` or an approved `.mcp.json`:** only the variable reference is stored; the host supplies the value in the CLI environment. Native clients use Windows loopback; WSL clients use loopback only in a verified mirrored/relay topology.

```json
{
  "mcpServers": {
    "aerodirector": {
      "type": "http",
      "url": "http://127.0.0.1:43127/mcp",
      "headers": {"Authorization": "Bearer ${AERODIRECTOR_MCP_TOKEN}"}
    }
  }
}
```

**UNVERIFIED — proposed registration syntax:** an equivalent HTTP `claude mcp add` uses `--header 'Authorization: Bearer ${AERODIRECTOR_MCP_TOKEN}'` with single quotes in PowerShell/Bash to preserve the literal reference. Prefer the documented JSON/config path for variable expansion; expansion of a persisted header created through this exact add command was not tested.

```powershell
claude mcp add --transport http --scope user aerodirector http://127.0.0.1:43127/mcp --header 'Authorization: Bearer ${AERODIRECTOR_MCP_TOKEN}'
```

```bash
claude mcp add --transport http --scope user aerodirector http://127.0.0.1:43127/mcp --header 'Authorization: Bearer ${AERODIRECTOR_MCP_TOKEN}'
```

**VERIFIED (command):** `--mcp-config` accepts JSON strings or files, and `--strict-mcp-config` limits MCP loading to those supplied configs. This provides a nonpersistent route for the app-launched bridge. **UNVERIFIED — proposed launch:**

```text
claude -p --output-format stream-json --verbose --include-partial-messages
  --permission-mode dontAsk --permission-prompts none --tools ""
  --strict-mcp-config --mcp-config <JSON-config-or-agent-native-path>
```

**VERIFIED (source):** Claude MCP startup timeout is configured through `MCP_TIMEOUT` in milliseconds; tool timing can be set per-server with a millisecond `timeout` field. **UNVERIFIED — proposal:** explicitly set task-appropriate bounds instead of inheriting long defaults. [MCP timing documentation](https://code.claude.com/docs/en/mcp).

## 9. Windows Rust process-management design

### 9.1 Execution-environment abstraction

**UNVERIFIED — proposed interface/data model:** keep provider protocol, execution environment and editor transport separate:

```text
AgentProvider: availability, capabilities, runTask, cancel, resumeSession, events
ExecutionEnvironment: NativeWindows | Wsl { distro, linuxUser }
ExecutableCandidate: path, version, environment, installationKind, capabilities
AgentWorkspace: editorWindowsRoot, agentNativeRoot, mappedPaths
SessionBinding: provider, environment, executableVersion, cwd, sessionId
McpEndpoint: StdioShim | Http { url, tokenHandle, editorInstanceId }
ProcessSupervisor: ownedProcess, jobHandle, LinuxSupervisorHandle?, IO, deadlines
```

**UNVERIFIED — proposal:** choose the environment before checking auth. Persist session/environment bindings, not tokens. Detect installations with read-only version/help/status probes and a bounded capability cache. Make unsupported features visible rather than inferring support from a version number alone.

### 9.2 Discovery and launch

**VERIFIED (Rust primary docs):** `Command::arg` avoids a normal shell, but Windows `cmd.exe` and batch files use different argument parsing and require special care for untrusted input. Relative program paths combined with cwd are also platform-sensitive. [Rust Command](https://doc.rust-lang.org/std/process/struct.Command.html).

**UNVERIFIED — proposal:** discover absolute candidates, prefer `.exe`, and revalidate selected paths before launching. On Windows enumerate PATH/PATHEXT, known per-user native locations, and npm global shim locations. Use `Get-Command ... -All`/`where.exe` as diagnostics, not as a dependency on PowerShell script execution. The observed npm shim is older than native Codex here.

**UNVERIFIED — proposal:** `.cmd` is not a PE executable for direct `CreateProcessW`. Either select a genuine installed native agent binary, or deliberately use a tested batch-launch path. Avoid taking an npm vendor-internal binary layout as a permanent public API. If `cmd.exe` is necessary, use fixed trusted executable syntax, careful Windows quoting and prompt-on-stdin; never concatenate a user prompt into `/c` command text. PowerShell `.ps1` execution policy and UNC cwd are additional shim complications.

**VERIFIED (installed `wsl.exe --help`):** `-e/--exec` runs without the default Linux shell; `-d` selects a distro; `--cd` accepts absolute Linux paths or absolute Windows paths; `-u` selects a Linux user. This help invocation itself returned `255`, so CLI help exit codes should not be confused with runtime failure.

**UNVERIFIED — proposal:** native host launches `wsl.exe -d <saved-distro> --cd <agent-cwd> -e <absolute-linux-cli> ...` with argument arrays. Resolve the Linux executable inside that exact distro/user; `-e` does not source `.bashrc`, so a GUI host cannot assume an interactive shell's PATH. A narrowly fixed discovery shell is acceptable if needed; never put task text into it. Do not silently use another/default distro on failure.

### 9.3 Native kill-tree containment

**VERIFIED (Win32 docs):** a Job Object can manage associated processes together; ordinary CreateProcess descendants inherit job membership subject to breakaway/nested-job rules. `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` terminates associated processes when the last handle closes; `TerminateJobObject` explicitly ends the job. [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects).

**VERIFIED (Win32 docs):** `CREATE_SUSPENDED` prevents the initial thread from running until resumed. **UNVERIFIED — proposal:** for reliable containment, create a child suspended, assign it to a kill-on-close job, then resume its initial thread. This avoids the post-spawn race in which a child creates descendants before assignment. Implement with a suitable Win32 layer and check every call. If job assignment fails, fail safely before running the child; do not pretend `Child::kill` is equivalent. [Process creation flags](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags).

**VERIFIED (Tokio docs):** dropping a process handle does not kill the child by default; `kill_on_drop` changes direct-child behavior, and explicit waiting/reaping matters. **UNVERIFIED — proposal:** use it as secondary cleanup, not a whole-tree guarantee. Restrict inherited handles to the intended stdio handles and keep the job handle noninheritable. [Tokio process command](https://docs.rs/tokio/latest/tokio/process/struct.Command.html), [redirected child IO](https://learn.microsoft.com/en-us/windows/win32/procthread/creating-a-child-process-with-redirected-input-and-output).

### 9.4 WSL lifecycle limitation

**UNVERIFIED — unresolved:** Windows Job Objects attached to `wsl.exe` do not establish a documented guarantee that all Linux descendants will die when the launcher/job dies. Version probes did not test cancellation. Do not promise kill-tree across the VM boundary or invoke `wsl --shutdown` / `--terminate` to stop one task: those operations affect other work.

**UNVERIFIED — proposal:** use a small Linux supervisor in the selected distro. It launches the agent in a dedicated process group, owns pipes and a control channel, and on cancellation sends graceful termination then bounded SIGKILL to the owned group. A parent-death/EOF strategy and group identity guard are required for host crashes. Detached children may escape process groups; validate actual agent behavior, and consider a task-scoped cgroup with verified permissions if stronger containment is needed. Keep the Windows Job Object for the Windows launcher/shim side as well.

**UNVERIFIED — proposal:** prefer app-server's turn interrupt when available; for one-shot exec/Claude use supervised process cancellation. Do not rely on stdin EOF or a Windows Ctrl-C event as a proven universal graceful cancellation mechanism. Console control events require the right console/group setup and handler; hidden GUI-launched processes cannot be assumed to have it.

### 9.5 IO, encoding, timeouts and cancellation

**VERIFIED (MCP spec):** MCP uses UTF-8; stdio framing is one JSON-RPC message per line and stdout must contain only protocol messages. [Transport specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#stdio).

**UNVERIFIED — proposal:** future Rust host should:

1. Read stdout and stderr concurrently with separate async consumers. Never wait for exit before draining pipes.
2. Decode stdout incrementally as UTF-8, handle split multibyte characters, accept LF/CRLF, impose a bounded maximum frame size, and report malformed protocol frames. Treat stderr as diagnostics with its own lossy-display policy if needed.
3. Do not force a console code page change to make agent JSON work. Discovery tools such as `wsl --list` can emit UTF-16LE: this machine did, so use a decoder specific to each probe rather than one global assumption.
4. Apply backpressure and bounded queues; coalesce UI text deltas while preserving errors, approvals and terminal events. Large base64 images/tool results can exceed a small generic line-reader limit.
5. Use separate discovery/startup, approval-wait, idle/stall, tool-operation and overall-task deadlines. Proposed starting values: 10–20 s discovery, 30–60 s cold WSL startup, configurable task wall time, 5 s graceful cancellation. These are product defaults to test, not vendor constants.
6. Mark a cancelled task immediately at the editor boundary; stop accepting its new mutations, cancel owned analysis/render jobs, request provider cancellation, then escalate process cleanup. Drain remaining IO and reap the child.
7. On timeout/exit, preserve successful editor revisions; do not reinterpret a broken stream as completed work. No automatic replay of mutating tool requests without an idempotency key.
8. Redact prompts/paths according to user diagnostics settings, all bearer values and auth material. An application-issued MCP token in a child environment is not a secure boundary against agent shell access; constrain capabilities and enforce server permissions.

## 10. Paths and environment variables

### 10.1 Path mapping

**VERIFIED (commands):**

```text
wslpath -u 'C:\Users\<user>\Videos\Project'
  => /mnt/c/Users/<user>/Videos/Project
wslpath -w /home/<user>
  => \\wsl.localhost\Ubuntu\home\<user>
wslpath -w '<current-workspace-linux-path>'
  => C:\Users\<user>\Nextcloud\Projekty Programovanie\Windows Instalacky\AI Drone Video Studio
```

**VERIFIED (Microsoft docs):** Windows can access WSL files through `\\wsl$`; WSL can invoke Windows executables, and arguments passed to a Windows binary are not automatically converted. Mounted-drive roots are configurable, so `/mnt/c` is not a universal conversion rule. [File/command interoperability](https://learn.microsoft.com/en-us/windows/wsl/filesystems), [WSL interop](https://learn.microsoft.com/en-us/windows/dev-environment/wsl-interop).

**UNVERIFIED — proposal:** one `PathMapper` runs `wslpath` inside the selected distro for supported mappings; it keeps distro identity alongside every Linux/UNC path. Handle `\\wsl$\Ubuntu\...` and `\\wsl.localhost\Ubuntu\...` as distro paths, not local drive paths. Do not map a path belonging to a different distro by replacing prefixes. Reject ambiguous paths and inaccessible roots with a clear error.

**UNVERIFIED — proposal:** canonical editor media paths remain Windows-native; map only at the agent boundary. MCP tool arguments should primarily use project/clip/asset IDs, not arbitrary agent filesystem paths. For thumbnails/resources, either return data through MCP or supply an explicitly mapped accessible file. Native Windows FFmpeg/player behavior on Linux UNC paths, file locking, case sensitivity and performance need tests; mirror/proxy media into an editor-owned Windows cache if required.

### 10.2 Environment transfer

**VERIFIED (Microsoft docs):** `WSLENV` transfers selected variables. `/p` translates a path; `/l` handles path lists; `/u` includes a variable only when launching WSL from Win32; `/w` only when launching Win32 from WSL. **The direction flags are easily reversed; use these definitions.** [WSLENV flags](https://learn.microsoft.com/en-us/windows/wsl/filesystems#wslenv-flags).

**UNVERIFIED — proposal:** an AeroDirector-owned Windows launch sets the MCP token in the child environment and appends `AERODIRECTOR_MCP_TOKEN/u` to its existing `WSLENV` for a Linux HTTP client. Do not apply `/p` to secrets. For a Linux-launched Windows shim needing an environment value, the reverse direction requires `/w`; preferably let the shim resolve authorization on the Windows side instead.

**UNVERIFIED — proposal:** never replace or export the entire environment blindly. Preserve needed existing user configuration, respect managed policies, and keep provider authentication owned by the selected CLI. If claiming subscription billing, detect conflicting API/provider overrides rather than silently charging through them. Do not point Windows and Linux `CODEX_HOME` at a copied/shared credential directory; separate installed environments can authenticate and persist sessions independently.

## 11. WSL networking and named pipes

### 11.1 Reachability matrix

**VERIFIED (Microsoft sources):** NAT and mirrored modes differ; the following is the documented model, not a live TCP test on this machine. [WSL networking](https://learn.microsoft.com/en-us/windows/wsl/networking), [configuration](https://learn.microsoft.com/en-us/windows/wsl/wsl-config).

| Client → server | NAT | Mirrored |
|---|---|---|
| Windows → Windows loopback server | Windows `127.0.0.1` | Windows `127.0.0.1` |
| WSL → Windows server | Use Windows host/gateway IP; server must bind a reachable interface and firewall must permit it. A Windows loopback-only server is insufficient. | Documented Windows-host reachability through `127.0.0.1`; probe it. |
| Windows → WSL server | Localhost forwarding usually supports it; otherwise obtain WSL address. Depends on configuration. | Localhost reachability is documented; probe it. |
| WSL → WSL server | Linux `127.0.0.1` for that Linux networking context | Linux loopback; cross-host behavior needs an actual port test. |

**VERIFIED (source):** mirrored mode requires Windows 11 22H2+; Windows-host loopback through `::1` is unsupported. Firewall rules still apply. Runtime mode can differ from requested mode, including NAT fallback. [Mirrored networking](https://learn.microsoft.com/en-us/windows/wsl/networking#mirrored-mode-networking), [mode options](https://learn.microsoft.com/en-us/windows/wsl/wsl-config#configuration-settings-for-wslconfig).

**UNVERIFIED — proposal:** use `wslinfo --networking-mode` where available, with an unknown-mode fallback. Obtain NAT gateway from `ip route`, not from `/etc/resolv.conf` under modern DNS tunneling. IPs can change across WSL restarts. The observed gateway `172.23.208.1` is diagnostic evidence, not a fixed configuration value.

**UNVERIFIED — proposal:** keep HTTP loopback-only by default. NAT options, in preference order: stdio Windows shim; explicit tested relay; or an opt-in restricted Windows host-interface listener with a bearer token and narrow firewall rules. Do not quietly bind `0.0.0.0` to fix connectivity. Switching to mirrored mode changes host configuration and may require restarting WSL; do not make it a mandatory installer side effect.

### 11.2 Named pipes

**VERIFIED (source):** Windows named pipes are Win32 IPC, not either standard MCP transport. [Named Pipes](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipes), [MCP transports](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports).

**UNVERIFIED — scoped inference:** a Linux CLI cannot directly use a Windows `\\.\pipe\...` address as a POSIX socket/file or standard MCP endpoint. No documented general WSL named-pipe mapping was established here. A Windows executable launched from WSL can use Win32 pipes on the Windows side; that is an interop shim, not direct Linux pipe access. Do not encode a pipe path as an HTTP URL or Linux stdio command.

## 12. Transport recommendation for AeroDirector

**UNVERIFIED — proposed topology:**

```mermaid
flowchart LR
    N[Native Codex or Claude] -->|stdio MCP| S[Windows MCP shim]
    W[WSL Codex or Claude] -->|stdio via Windows executable interop| S
    S -->|Windows IPC| E[AeroDirector engine]
    N -->|Streamable HTTP and editor token| H[Windows loopback MCP endpoint]
    W -->|HTTP only with mirrored networking or relay| H
    H --> E
    A[AeroDirector agent adapter] -->|exec JSONL or conditional app-server RPC| N
    A -->|wsl.exe and Linux supervisor| W
```

### 12.1 Stdio shim as stable external setup

**VERIFIED (underlying mechanisms):** both CLIs support launching stdio MCP commands; Microsoft documents launching Windows executables from WSL with redirected IO. The cross-direction version probes succeeded here. These establish the primitives, not a working AeroDirector shim.

**UNVERIFIED — proposal:** shim is a separately invokable, GUI-free Windows executable. It starts no second editor/engine, resolves an authorized running editor instance, forwards MCP messages and emits protocol-only stdout. Windows-side IPC uses per-user access control and an instance/capability handshake. With the app stopped or multiple projects open, return a clear error/selection requirement rather than editing an arbitrary project.

**UNVERIFIED — proposal:** this gives external users a stable registration command without a changing port/token. The shim obtains its editor authorization through trusted Windows IPC; do not require a user to copy provider credentials or paste the editor's raw session token. Validate multi-session routing, disconnect behavior and WSL interop-enabled/disabled cases before shipping. If Windows executable interop is disabled, offer HTTP with a reachable topology or native CLI selection.

### 12.2 Streamable HTTP for managed in-app launches

**VERIFIED (specification):** Streamable HTTP supports JSON responses and SSE; clients advertise both. The spec calls for localhost binding, Origin validation and authentication. A dropped connection does not by itself cancel a tool request; explicit cancellation semantics are separate. [HTTP transport](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http).

**UNVERIFIED — proposal:** bind Windows `127.0.0.1` on an available port and create a random, high-entropy AeroDirector capability token per launched agent session. Scope it to editor instance/project/task; revoke on cancellation and shutdown. Authorize every request, validate Origin/Host appropriately, and negotiate the supported MCP version. The MCP session ID is not a replacement for authentication. Enforce limits before queuing mutations.

**UNVERIFIED — proposal:** supply Codex's token via `bearer_token_env_var`; supply Claude's via an environment-expanded JSON header. Keep endpoint/config temporary for in-app launches. For external terminals, use the stdio shim or an editor-owned launcher that provides the current environment: registering a variable name does not inject its value into already-running shells.

**UNVERIFIED — unresolved:** the exact Rust MCP SDK/version and its HTTP/cancellation semantics were not selected or tested in this scoped research. Standard transport compliance and compatibility with both installed CLIs are Phase 0/1 acceptance tests.

## 13. Session persistence, failover and project integrity

**VERIFIED (commands/schemas):** Codex exec returns a resumable thread ID; app-server separates thread/turn IDs; Claude print output includes a session ID and CLI resume support. Session storage belongs to the chosen CLI environment; `--ephemeral`/`--no-session-persistence` intentionally prevents later persistence.

**UNVERIFIED — proposed application rules:**

- Save provider, environment, cwd, executable identity/version and exact session ID per project/provider. Never use `--last`/`--continue` as the project's identity.
- Resume with current project revision, assets and constraints supplied through tools. Treat chat memory as context, not the editing database.
- Use editor-issued operation IDs and revision preconditions on mutating tools. A tool response lost after commit must be recoverable without duplicating the edit.
- A provider limit, auth failure or crash leaves committed revisions intact. Reconcile active jobs and provisional plans, then offer retry, provider switch or manual work.
- Switching Claude ↔ Codex starts/resumes the other provider's own session; transfer project facts and user intent, not credential files or a fake cross-provider session ID.
- Show task/approval/tool progress and exact terminal outcome. Distinguish unavailable, signed-out, quota-limited, denied operation, MCP offline and interrupted task.
- Stop must block later mutations from a cancelled task even if a provider request races with termination. Undo stays a separate revision action.

## 14. Required follow-up verification before implementation is accepted

**UNVERIFIED — proposed acceptance checks, not run in this research:**

1. Native Windows and WSL agents initialize the editor's stdio shim; names/tool schemas match; stdout stays clean.
2. Native and mirrored HTTP clients authenticate using only editor-issued environment tokens; NAT reports a topology error or selects the shim. Expired/wrong tokens fail before mutation.
3. Both CLI environments run a read-only project-identity task, then a controlled edit/undo task under the current vendor policy and explicit user action.
4. Codex exec JSONL handles success, failed turn, individual tool failure, truncated output, malformed line, unknown fields and large image/tool messages.
5. If app-server is pursued: resolve production-support wording, validate the selected installed protocol, request/notification demultiplexing, denied approvals, late approval replies, interruption and thread resume.
6. Native job cleanup is tested against actual descendants. WSL supervisor cleanup is tested separately; no collateral termination of another distro/task or shared daemon.
7. Paths with spaces, Slovak characters, non-default drive mounts, `\\wsl$`, `\\wsl.localhost`, inaccessible media and different distro roots are exercised.
8. Forced provider failure/quota limit during edits preserves committed revisions; retry cannot duplicate operations.
9. CLI upgrades invalidate/reprobe capabilities. Test at least the observed native/WSL version differences, not only latest GitHub main.

## 15. Probe audit and limits

**VERIFIED (read-only commands):** local help/status/version probes covered:

```text
codex --help
codex --version
codex login --help
codex login status
codex exec --help
codex exec resume --help
codex mcp --help
codex mcp add --help
codex app-server --help
claude --help
claude --version
claude auth status --help
claude auth status                  [only selected non-secret fields displayed]
claude mcp add --help
wsl.exe --list --verbose
wsl.exe --version
wsl.exe --help
wslinfo --networking-mode
wslinfo --help
wslpath -u / -w                    [sample paths]
ip route show default
Get-Command codex,claude,node,npm -All
```

**VERIFIED (probe nuance):** `wslinfo --wsl-version` also returned `3.0.1.0` successfully, although current `wslinfo --help` documents `--version`, not that spelling. Do not make the undocumented spelling a product dependency. `wsl.exe --help` returned `255` while still printing valid help. PowerShell probe output was explicitly encoded as UTF-8; WSL management-command output needed UTF-16LE decoding.

**VERIFIED (scope):** brief and vendor source were read; GitHub APIs/raw files and official documentation were fetched without cloning. No CLI login/logout, configuration modification, `mcp add`, executable installation, schema generation, agent turn, networking-mode change or kill test was performed. Ordinary CLI-owned incidental status/help behavior was not instrumented; this report does not claim a syscall-level proof of zero vendor side effects.

**VERIFIED (retrieval limits):** Claude `.md` endpoint fetches returned HTTP `403`; the official HTML pages were retrieved through the web tool instead. Later GitHub tree queries hit an API rate limit; already-fetched tree metadata and individually pinned raw schema/source files remained available. Two guessed Rust protocol source paths returned `404`; final protocol findings use the successfully fetched version-pinned JSON schemas, not guessed paths.

**UNVERIFIED — final support gate:** no primary source reviewed promises production support for AeroDirector's exact future paid, non-coding in-app workflow. The verified supported primitives are user-owned unmodified CLIs, published non-interactive interfaces and MCP. Keep that narrower claim in product copy, preserve external MCP fallback, and resolve app-server's explicit experimental/production limitation before selecting it as a default shipping dependency.
