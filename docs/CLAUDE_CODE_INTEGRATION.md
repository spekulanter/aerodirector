# AeroDirector — Claude Code Integration

- **Status:** planning baseline, 2026-10-05. Every CLI behaviour below was verified on 2026-10-05 against Claude Code **2.1.289 (WSL)** and **2.1.286 (Windows)** (R-AI test machine table). It **must be re-verified at implementation time** (§8).
- **Sources:** Ruling 6 in [`proposal/POLLY_SYNTHESIS.md`](proposal/POLLY_SYNTHESIS.md); C17, C21 and D#27, D#28, D#31 in [`proposal/CLAUDE_RESPONSE.md`](proposal/CLAUDE_RESPONSE.md); [`research/ai-cli-mcp.md`](research/ai-cli-mcp.md) (R-AI) §1, §3.4, §4; [`research/codex-bridge-wsl.md`](research/codex-bridge-wsl.md) (R-CX); brief §26, §28–29, §50.
- **Scope:** Claude Code only. Codex is covered by [CODEX_INTEGRATION.md](CODEX_INTEGRATION.md). Both use the same MCP server ([MCP_DESIGN.md](MCP_DESIGN.md)).

---

## 1. Stance

1. **Mode A is the shipped integration**, and it satisfies MVP criteria 15–17 (Ruling 6). The user installs Claude Code normally and signs in through Claude Code's own flow with their subscription. Their Claude Code connects to AeroDirector's MCP server. AeroDirector **never** reads, stores, proxies or requests Claude credentials, and it never asks the user to paste tokens or cookies (brief §26, §50).
2. **Assisted interactive launch.** "Open in Claude Code" starts the user's unmodified, **interactive** `claude` in a terminal. The user types; this is ordinary use of Claude Code.
3. **Mode B is not built in the MVP.** Mode B means AeroDirector spawns the user's subscription-authenticated `claude -p` headlessly. It is revisited only after **written confirmation from Anthropic** (§6). No Mode B code, Labs toggle or WSL supervisor ships (C21).
4. **The API-key provider** (a user-supplied Anthropic API key, fully sanctioned) arrives with the in-app chat in **Phase 3**.

## 2. Setup — Windows native and WSL

The Windows install and the WSL install of Claude Code are **independent**: separate versions, separate credential stores (`%USERPROFILE%\.claude` vs `~/.claude`) and separate MCP configs. AeroDirector therefore treats each `(environment, install)` as its own provider card (R-AI test machine table).

**Flow (Settings → AI Providers → Claude Code · ⟨env⟩ → Connect):**

1. **Detect** the installs (§3) and let the user pick one if there are several.
2. **Connect** mints a **grant** (label "Claude Code · ⟨env⟩") and builds the registration command.
3. **[Copy setup command]** copies the command. The user pastes it into the matching terminal: PowerShell/Windows Terminal for Windows, or the WSL shell for WSL.
4. **[Test]** checks two things, and shows them as two separate results with the precise failing step:
   - **Reachable.** The shim has opened an authenticated connection on this grant. `claude mcp get` and `claude mcp list` health-check the server by spawning the shim, so this usually turns green right after paste detection (§4). It proves the shim, pipe and grant work. It does **not** prove that Claude Code can call tools.
   - **Client tool round-trip.** AeroDirector has received a `tools/call` that **Claude Code itself sent** on this grant and returned a successful result. AeroDirector cannot trigger this without running Claude Code headlessly, which it does not do. The card therefore asks the user to type one line in their Claude Code session, for example *"Call the aerodirector pairing_status tool"* (copied to the clipboard), and turns green when that call arrives. Calls the server makes to itself never count.

**Commands** (`--scope user` because AeroDirector is a global tool, R-AI §1.3). They are generated from the **actual** install path and never hardcoded:

```powershell
# Windows native (PowerShell)
claude mcp add --scope user aerodirector -- "C:\Users\<user>\AppData\Local\Programs\AeroDirector\aerodirector-mcp.exe" --grant adg_XXXXXXXX
```

```bash
# WSL — the same Windows shim, launched through interop; path from PathMapper (honours a custom automount.root)
claude mcp add --scope user aerodirector -- "/mnt/c/Users/<user>/AppData/Local/Programs/AeroDirector/aerodirector-mcp.exe" --grant adg_XXXXXXXX
```

**Notes:**

- **Where the token ends up.** The grant token is stored in Claude Code's user config (`~/.claude.json` or the Windows equivalent), which other same-user processes can read. This is accepted by the threat model ([MCP_DESIGN.md §2.5](MCP_DESIGN.md)), and the setup screen says so. *[Revoke access]* invalidates the grant immediately.
- **WSL requirements.** WSL needs interop enabled (the default). Setup checks `WSLInterop` and explains how to fix it if disabled. Loopback HTTP is **not** offered as the WSL default: it fails under NAT networking (VERIFIED, R-AI §3.4). It becomes an option only when mirrored networking is detected *and* the user opts in.
- **Renders need confirmation.** `render_final` sets `_meta["anthropic/requiresUserInteraction"]=true`, so Claude Code asks for approval on every call. AeroDirector also asks in its own UI, which is authoritative. The only exception to the in-app confirmation is per-project trusted mode ([MCP_DESIGN.md §5.6](MCP_DESIGN.md)): off by default, shown with a visible badge, limited to `render_final` into the project's `exports/` folder, never overwriting a file and never skipping draft acceptance. (Under `--permission-mode dontAsk` such a tool is denied. That mode is irrelevant to interactive Mode A.)
- **Re-registering.** If the user moves the install or rotates a grant, the card shows *MCP configured: stale* and a fresh command.

## 3. Detection (no credential reads)

All probes are **bounded subprocesses** launched with argument arrays, never a shell string with user content (R-CX §9.2). Results are cached per `(env, executable path, version)`.

| Status item | Windows native | WSL `<distro>` |
|---|---|---|
| Installed | `where claude` → list **every** candidate (`claude.exe`; npm `.cmd` shims are flagged because they are not directly executable PE files, R-CX) | `wsl.exe -l -v` → per distro `wsl.exe -d <distro> --exec bash -lc "command -v claude"`. This is a fixed discovery string with no user or task text. The **absolute path** is cached, because `wsl.exe -e claude` fails when the PATH comes only from the login shell (VERIFIED). |
| Version | `<abs>\claude.exe --version` → `2.1.286 (Claude Code)` | `wsl.exe -d <distro> --exec <abs> --version` |
| Signed in | `claude auth status --json` | same via `wsl.exe … --exec <abs> auth status --json` |
| MCP configured | `claude mcp get aerodirector`: exit code, plus whether the command contains our shim path and a grant prefix. The output contains the grant token, so it is parsed in memory and never logged. | same |
| MCP reachable | Server-side: the shim opened an authenticated connection on this grant (often triggered by the `mcp get` health check) | same |
| Client tool round-trip | Server-side: a `tools/call` sent by Claude Code on this grant completed successfully (§2, step 4). Shown separately from *reachable*. | same |

**`claude auth status --json` handling:**

- **Exit codes:** 0 = authenticated, 1 = not authenticated (R-CX, VERIFIED). Any other result is shown as *Unknown (probe failed)*, never as "signed out".
- **Allow-listed fields only:** parse `loggedIn`, `authMethod` and `subscriptionType`, and drop the rest immediately.
- **Never logged, persisted, displayed or sent to an agent:** `email`, `orgId`, `orgName`, and any other field (R-AI R12). A seeded-value test asserts their absence from every log and diagnostics output (SP-10).
- **Auth classification.** The allow-listed fields map to one of four classes. The exact `authMethod` strings are recorded in SP-11 (§8, item 2), and any value not in that recorded table maps to *unknown*:

| Class | Meaning | Card text |
|---|---|---|
| **Subscription** | claude.ai login (Pro, Max, Team, Enterprise) | *Signed in (subscription)* |
| **API** | Claude Console login or an API key or token | Warning: *"Claude Code is using API billing, not your subscription."* |
| **Cloud** | Amazon Bedrock, Google Cloud, Microsoft Foundry, or a Claude apps gateway | *Signed in (cloud provider)*, neutral; billing is the organization's |
| **Unknown** | Field missing, new value, or probe failed | *Unknown*; never shown as "signed out" |

- **Environment variables are a possible override, not a verdict.** Claude Code picks credentials by precedence: cloud-provider variables (`CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`) first, then `ANTHROPIC_AUTH_TOKEN`, then `ANTHROPIC_API_KEY`, then `apiKeyHelper`, and the subscription login last (official [Authentication](https://code.claude.com/docs/en/authentication) page, re-checked 2026-10-05). In interactive mode Claude Code asks once whether to use a present `ANTHROPIC_API_KEY` and remembers the answer, so the variable's presence does not prove which credential is in use. When we can observe one of these variables, the card shows *"An API key or cloud setting in this environment may override your subscription. Check `/status` in Claude Code."* We check only for **presence** and never read or log values. The environment we observe can also differ from the terminal the user runs `claude` in, which is another reason this stays a hint.

**Never:**

- open `.credentials.json`, `~/.claude.json` or the keychain;
- read `CLAUDE_CODE_OAUTH_TOKEN`;
- run `claude setup-token`;
- implement "Sign in with Claude".

These rules are enforced by a runtime file-access audit in SP-10. A CI grep for credential-file path literals serves only as a lint hint (C18 F-7).

`claude doctor` output is offered to the user through *[View details]*, never parsed for secrets.

## 4. Copy-setup-command UX

- **Command generation.** The command is generated per card from: the selected executable's environment, the PathMapper translation of the installed shim path, and a fresh grant.
- **Copy button behaviour.** It copies the exact string. Next to it: *"Paste this into **Windows PowerShell**"* or *"…into your **WSL Ubuntu** terminal"*, plus a one-line explanation that the command lets Claude Code talk to AeroDirector on this PC only.
- **Visibility.** The token part is masked on screen (`adg_••••1f3c`). The clipboard receives the full command, and the clipboard is not cleared automatically.
- **Paste detection.** After the copy, the card polls `claude mcp get aerodirector` every few seconds for up to 2 min. When it sees the registration, it advances to *MCP configured ✓* and prompts *[Test]*.

## 5. "Open in Claude Code" (assisted interactive launch)

**Purpose:** start a ready-to-go Claude Code session for the current project without the user typing setup.

**Preconditions:** the card shows *signed in* and *MCP configured*. Otherwise the button explains what is missing.

**Launch:**

- **App-owned workdir:** `%LOCALAPPDATA%\AeroDirector\agent-workdirs\<task>\` (WSL: its `/mnt/c/...` mapping). It is **never** a footage folder or the project folder.
- **Before launch,** AeroDirector, acting as the user, creates the task under the grant of the selected card with the task type picked in the dialog. For a *Continue in…* hand-off it also creates the correctly owned copy of the draft ([AI_DIRECTOR.md §7](AI_DIRECTOR.md)).
- **Workdir contents:**
  - `CLAUDE.md` + `AGENTS.md` containing the project brief: project name and `project_id`, the `task_id` (and `draft_id` for a hand-off), "start with `project_get_overview`; bind with `session_bind_project` if asked; pass this `task_id` on every call; all edits go into a draft; the user accepts", and the task type;
  - `AERODIRECTOR_TASK.md` containing the user's request typed in the AI Director panel.
- **What the workdir must not contain:**
  - **No `.mcp.json` is written.** The user-scope registration is already in place, so a project-scope file would only add a second copy of the grant token and an extra approval prompt.
  - **No hooks and no settings.**
- **Process:** launched with **argument arrays**. The prompt text never goes on a command line:
  - Windows: `wt.exe -d <workdir> -- <abs claude.exe>`; without Windows Terminal: `conhost.exe`-hosted `<abs claude.exe>` with the cwd set to the workdir.
  - WSL: `wt.exe -- wsl.exe -d <distro> --cd <linux-workdir> --exec <abs claude>`.
- **After launch:** the user says "do the task in AERODIRECTOR_TASK.md" (the panel shows this hint and copies it to the clipboard), or types anything else. AeroDirector does not inject keystrokes.
- **Attribution:** activity is attributed through the grant and the task named in the brief.
- **No session capture in the MVP.** AeroDirector does not record or resume Claude Code session ids; continuation is the human-controlled hand-off in [AI_DIRECTOR.md §7](AI_DIRECTOR.md). Automatic session capture belongs to Phase 3. The env label from the shim's hello is shown but is **unverified**.

**Why an app-owned cwd.** Claude Code runs project-local hooks (`.claude/settings.json`) and `.mcp.json` servers from its cwd. An app-owned, content-controlled directory prevents **project-local** hooks only. User-level settings remain the user's own business (C21 wording). Interactive sessions show Claude Code's workspace-trust dialog for the new folder the first time; that is expected.

**Naming (R-AI §1.4).** The UI may say in plain text that the feature *"uses your installed Claude Code"*, and the button text "Open in Claude Code" describes launching the user's own installed product. "Claude Code" and Anthropic marks are **not** used as an AeroDirector feature or product name, and no Anthropic logo is shown. The brand-review item is in §8.

## 6. Policy stance and Mode B deferral

Quoted from Anthropic's Claude Code *Legal and compliance* page, "Authentication and credential use" (R-AI §1.4, VERIFIED 2026-10-05, <https://code.claude.com/docs/en/legal-and-compliance>):

> "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications."

> "Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication … Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow."

> "…Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription…"

> "Advertised usage limits for Pro and Max plans assume ordinary, individual usage of Claude Code and the Agent SDK."

From the Agent SDK overview (<https://code.claude.com/docs/en/agent-sdk/overview>):

> "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."

**Reading** (an interpretation, not legal advice):

| Mode | Assessment | Decision |
|---|---|---|
| A — the user's own Claude Code connects to our MCP server | Ordinary use of Claude Code; no credential handling by us | **Ship (MVP)** |
| A+ — assisted *interactive* launch of the unmodified binary, the user types | Ordinary use (low-risk interpretation) | **Ship (V2)** |
| B — AeroDirector spawns the user's `claude -p` headlessly | Gray zone: it fits "unmodified binary, own subscription", but conflicts with "should use API key authentication" and "route requests … on behalf of their users". Anthropic's policy changed several times in 2026 (R-AI R1). | **Not built.** Revisit only with written confirmation from Anthropic, recorded in an ADR (Ruling 6). Owner question **Q2** asks whether Mode A is acceptable for the MVP. |
| B′ — bundle or preinstall `claude` | Requires accepting the Commercial Terms and their conditions | **Never**; detect the user's install only |
| C — own "Sign in with Claude", reading `.credentials.json` or `CLAUDE_CODE_OAUTH_TOKEN` | Explicitly prohibited | **Never** |
| D — a user-supplied Anthropic API key | Fully sanctioned | **Phase 3** (in-app chat) |

## 7. The `--bare` and `-p` cwd traps

These traps concern only a future Mode B or any headless use. They are recorded so no one walks into them.

- **`--bare` never reads OAuth or the keychain.** It accepts only `ANTHROPIC_API_KEY` or `apiKeyHelper`.
  - The docs call it "the recommended mode for scripted and SDK calls" and say it "will become the default for `-p` in a future release" (R-AI §1.1).
  - **Consequence 1:** any subscription-backed headless use must **never** pass `--bare`.
  - **Consequence 2:** once bare becomes the default for `-p`, subscription-backed `-p` may stop working entirely unless an opt-out flag exists.
  - **Mitigation:** Mode A does not use `-p` and is unaffected. Detection probes (`--version`, `auth status`, `mcp get`) are not `-p` calls. Any future Mode B must feature-detect auth through `system/init.capabilities` or the auth error, and fall back to Mode A.
- **`-p` skips the workspace-trust dialog and runs whatever is in the cwd.** The headless docs say: *"Without `--bare`, a `-p` session runs the hooks in a project's `.claude/settings.json` and connects the servers in its `.mcp.json`, even in a folder you've never trusted"* (R-AI §1.2). Any non-interactive launch must therefore:
  - use an app-owned, empty-except-brief cwd;
  - pass `--strict-mcp-config` and `--tools ""` (or `--restricted`);
  - never run inside a footage or project folder.
- **`ANTHROPIC_API_KEY` in the environment** is always used by `-p` when present, which silently switches billing to the API (interactive sessions ask once instead). A spawned process would have to drop it from the environment unless the user explicitly chose API mode.

## 8. Re-verify at implementation time

Run as part of **SP-11** and again at each release (CLI versions move fast; R-AI R9). Record the versions and outputs in the ADR.

| # | Item | Why |
|---|---|---|
| 1 | `claude --help`, `claude mcp add --help`: `--scope user`, the `--` separator, argument passthrough for `--grant` | Syntax drift |
| 2 | `claude auth status --json`: field names, exit codes, and the `authMethod` and `subscriptionType` values for subscription, Console, API key, cloud provider (Bedrock, Google Cloud, Foundry), gateway, logged-out and expired. Record them as the classification table. | Auth classification (§3) |
| 3 | `claude mcp get` and `claude mcp list`: output shape and exit codes; confirm that the health check spawns the shim, so it proves reachability only | Status card, paste detection, reachable vs client round-trip |
| 4 | MCP protocol negotiation over **stdio** in the v2 client runtime (2026-07-28 vs 2025-11-25; `MCP_SDK_GENERATION`, `MCP_PROTOCOL_NEGOTIATION`) | Both revisions must work (MVP #14) |
| 5 | Image content in tool results and the `MAX_MCP_OUTPUT_TOKENS` default (25 k); the 50 k-char file-spill rule | Contact-sheet sizing |
| 6 | `_meta["anthropic/requiresUserInteraction"]` still honoured | `render_final` double confirmation |
| 7 | stdio idle timeout (30 min) and `MCP_TOOL_TIMEOUT`; `job_wait` ≤45 s still fits | Long jobs |
| 8 | Interop shim from WSL carries the same logon SID (pipe DACL) | **SP-10** |
| 9 | Windows Terminal `wt.exe -d` / `wsl.exe --cd … --exec` launch with Unicode and space-containing paths | Assisted launch (R-AI S3) |
| 10 | The legal-and-compliance page, the Agent SDK page, and the support article on Agent SDK plan usage (paused 2026-06-15) | **Policy can change**; Mode B stays deferred unless confirmed in writing |
| 11 | `--bare` default status for `-p` | Only matters if Mode B is ever approved |
| 12 | Naming rules ("uses your installed Claude Code"; no product/feature name, no logo) against the current brand guidance | Button and card text |
