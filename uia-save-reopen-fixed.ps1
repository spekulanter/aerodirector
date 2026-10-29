# UIA save/reopen + timeline clip persistence proof — v6.
# v6 fixes (cross-review blockers):
#   1. Validate actual clip records (nonempty IDs, valid in/out), not just count
#   2. Set and verify in/out marks via UIA after each keypress
#   3. Verify Source Monitor focus before sending E
#   4. Isolate project root — clean stale files before run
#   5. After reopen, verify app's UIA state, not just reread file
#   6. Fixture must be 29.97fps (30000/1001), validated by ffprobe
# Windows PowerShell 5.1.
param(
  [string]$Exe = 'C:\dev\aerodirector-wt\studio-import-pr80-build-20261009\target-windows\debug\aerodirector.exe',
  [string]$Root = 'C:\dev\aerodirector-reviews\timeline-persistence-uia-fix-20261010\run6'
)
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -Namespace Ad -Name W -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
'@
$A = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]

