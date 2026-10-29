# Native UI Automation Smoke Test Results

## PR Information
- PR: https://github.com/spekulanter/aerodirector/pull/47 (Depends on PR43)
- Base: `f2e64e2b37c0fc14f77e6c97e31afaae7da4cf3f`
- Head: `d506f810d67e6876bc91735f91add724bb627538`
- Diff: `C:\dev\aerodirector-wt\native-ui-resume` (committed in branch `recovery/native-ui-resume`)

## Case Coverage & Run Results
The test successfully bootstrapped, built the target via Cargo/Pnpm, launched the application, connected to WebView2 CDP, and interfaced with Windows UI Automation.

**Executed test steps:**
- Application window spawn and class validation
- WebView2 CDP WebSocket connectivity
- NATIVE mode indicator check
- Initial home screen state ("No project open")
- "New Project" modal opening

**Failures and Bug Identifications:**
- *Bug 1:* Clicking the "Create" button on the New Project modal **fails to transition the app to the Studio screen**. The application remains on the Home screen ("No project open"), causing subsequent automation (like "Save As" and preview assertions) to fail completely.
- *Bug 2:* Project revision state remains at `rev 0` even after attempting creation.
- *Bug 3:* Empty preview guard assertions fail due to the lack of timeline mount.

## Execution Details
- Model: Gemini 3.1 Pro (Low) by Google
- Runtime Execution: `scripts/native-ui-smoke.ps1` via PowerShell in Windows
- Log Output Dir: `C:\dev\aerodirector-reviews\a0-native-ui-smoke-harness\run-20261008-132147`

## Remaining Blockers
- **Critical Blocker:** The "Create" project handler in the React UI is either throwing an unhandled exception or failing to trigger the route change to the Studio UI. This blocks testing of all subsequent timeline, media import, and video export functionality. The application source code needs fixing before the UI smoke test can proceed further.
