# Native owned-launch control pair (diagnostic only)

Scope: diagnostic harness/helpers. No production Rust/Wry/Tauri change, no registry
change, no install/dependency, no global configuration.

- `OwnedEnv.cs` - read-only Win32 environment-block reader for ONE PID the harness
  spawned (`OpenProcess(QUERY_INFORMATION|VM_READ)`, `NtQueryInformationProcess`
  -> PEB -> `RTL_USER_PROCESS_PARAMETERS`, `ReadProcessMemory`). The parser returns
  ONLY `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` and `WEBVIEW2_USER_DATA_FOLDER`;
  every other variable is dropped in memory. x64 targets only.
- `owned-launch-pair.ps1` - launches the supplied `aerodirector.exe` (SHA256 gate)
  twice via `ProcessStartInfo` (`UseShellExecute=$false`), each with a fresh unique
  profile: `run1-unset` (CDP variable removed) and `run2-cdp` (explicit
  `--remote-debugging-port=<free port>`). Records owner env keys, owned process
  tree + command lines, TCP listeners, `/json/version` + `/json/list`, then kills
  ONLY processes it owns (identity = PID + creation time, or command line carrying
  its unique profile dir; PIDs 35196/44548 are hard-refused) and removes its profiles.
- `check-owned-launch-evidence.ps1` - `-SelfTest` (parser + reader against a harmless
  `ping.exe` it spawns) and `-EvidenceDir` (re-derives each gate from raw evidence).

```
powershell -NoProfile -ExecutionPolicy Bypass -File check-owned-launch-evidence.ps1 -SelfTest
powershell -NoProfile -ExecutionPolicy Bypass -File owned-launch-pair.ps1 -ExePath <exe> -OutDir <dir>
powershell -NoProfile -ExecutionPolicy Bypass -File check-owned-launch-evidence.ps1 -EvidenceDir <dir>
```

This tool reports observations only; it does not infer a root cause.
