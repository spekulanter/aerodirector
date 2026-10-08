# Native Windows UI Smoke Harness

This test harness runs a full end-to-end acceptance test for the AeroDirector desktop application. It drives the actual native UI via UIAutomation and WebView2 CDP, simulating a real user workflow without backend bypasses.

## Running the Harness

Run `scripts/native-ui-smoke.ps1` from a PowerShell prompt on Windows.
The script performs the following actions:
1. Builds the frontend (pnpm build) and backend (cargo build).
2. Launches the application.
3. Automates the UI using Windows UIAutomation (interacting with native dialogs) and WebView2 CDP (interacting with the DOM).
4. Verifies project creation, media import, timeline editing, project persistence, and video export (1080p and 4K30).
5. Outputs a detailed JSON summary in the run directory.
