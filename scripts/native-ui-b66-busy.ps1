[CmdletBinding()]
param(
    [string]$ExePath = '', [string]$FixtureProject = '', [string]$RunBase = '',
    [string]$ExpectHead = '', [string]$ExpectBase = 'f9599f189435bb74d08877938a62a81edecca8cb',
    [string]$ProductTree = '', [string]$ProductHead = '',
    [ValidateSet('head', 'base')][string]$Arm = 'head', [int]$CdpPort = 0,
    [int]$DeadlineSec = 900, [int]$WindowSec = 60, [int]$CdpRecvTimeoutSec = 20,
    [int]$TargetSeconds = 3, [switch]$CleanRunDir
)
$ErrorActionPreference = 'Continue'
$Error.Clear()
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace B66 -Name Win -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l, uint flags, uint ms, out System.IntPtr res);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.IntPtr w, System.Text.StringBuilder l, uint flags, uint ms, out System.IntPtr res);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsWindowVisible(System.IntPtr h);
// Every window message is bounded (3 s, abort if hung) so a busy or hung target
// can never block the harness.
public static bool Msg(System.IntPtr h, uint m, long w, long l) {
    System.IntPtr r;
    return SendMessageTimeout(h, m, (System.IntPtr)w, (System.IntPtr)l, 2u, 3000u, out r) != System.IntPtr.Zero;
}
public static string GetText(System.IntPtr h) {
    var sb = new System.Text.StringBuilder(2048); System.IntPtr r;
    if (SendMessageTimeout(h, 0x000D, (System.IntPtr)2048, sb, 2u, 3000u, out r) == System.IntPtr.Zero) return "";
    return sb.ToString();
}
'@
$TopBar = '.TopBar-actions'; $Status = '.TopBar-status'; $Btn = 'button.Button'
$Screen = '.Screen'; $StudioSel = '.Studio .Studio-main'
$ClipsSel = '.TimelineClip'; $PlayheadSel = '.TimelinePlayhead'
$Controls = @('New', 'Open', 'Save', 'Save As', 'Close')
$repo = Split-Path -Parent $PSScriptRoot
$script:sw = [Diagnostics.Stopwatch]::StartNew()
$script:seq = 0; $script:failures = 0; $script:cdpMid = 0; $script:activated = @{}
$script:deadline = (Get-Date).AddSeconds($DeadlineSec)
$script:ws = $null; $script:tok = [System.Threading.CancellationToken]::None
$script:appProc = $null; $script:appEl = $null
$script:eventsPath = ''; $script:logPath = ''; $script:runRoot = ''
function Say($m) {
    $line = [string]$m
    Write-Host $line
    if ($script:logPath) { Add-Content -LiteralPath $script:logPath -Value $line -Encoding UTF8 }
}
function Fail($msg) { $script:failures++; Say ('FAIL: ' + $msg) }
function Fatal($msg) { Fail ('FATAL: ' + $msg); throw $msg }
function Ev([hashtable]$o) {
    if (-not $script:eventsPath) { return }
    $script:seq++
    $o['seq'] = $script:seq; $o['ms'] = $script:sw.ElapsedMilliseconds
    Add-Content -LiteralPath $script:eventsPath -Value ($o | ConvertTo-Json -Compress -Depth 6) -Encoding UTF8
}
function Gate([string]$name, [bool]$ok, [string]$detail) {
    Ev @{ ev = 'gate'; name = $name; ok = $ok; detail = $detail }
    if ($ok) { Say ('PASS: preflight ' + $name) } else { Fail ('preflight ' + $name + ': ' + $detail) }
    return $ok
}
function EvError([string]$stage, [string]$message, [string]$row) {
    $o = @{ ev = 'error'; stage = $stage; message = $message }
    if ($row) { $o['row'] = $row }
    Ev $o; Fail ($stage + ': ' + $message)
}
function Timing([string]$phase, [int]$elapsedMs, [int]$budgetMs) {
    Ev @{ ev = 'timing'; phase = $phase; elapsed_ms = $elapsedMs; budget_ms = $budgetMs; exceeded = ($elapsedMs -gt $budgetMs) }
}
function Guard-Deadline([string]$where) {
    if ((Get-Date) -gt $script:deadline) { Fatal ('overall deadline exceeded at ' + $where) }
}
function App-Alive {
    if (-not $script:appProc) { return $false }
    try { $script:appProc.Refresh(); return (-not $script:appProc.HasExited) } catch { return $false }
}
function Note-AppExit([string]$stage) {
    Ev @{ ev = 'app'; state = 'exited'; stage = $stage; expected = $false }
    Say ('app exited during: ' + $stage)
}
$script:knownErrors = 0
function Test-PortFree([int]$port) {
    $e0 = @($Error).Count
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $port); return $false } catch { return $true } finally { $c.Close(); $script:knownErrors += (@($Error).Count - $e0) }
}
function Get-FileSha([string]$path) {
    try {
        if (Test-Path -LiteralPath $path -PathType Leaf) { return ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash).ToLowerInvariant() }
    } catch {}
    return ''
}
function Get-Head([string]$r) { return ((& git -C $r rev-parse HEAD 2>$null) | Out-String).Trim() }
function Get-Dirty([string]$r) { $o = (& git -C $r status --porcelain 2>$null); if ($null -eq $o) { return 0 }; return @($o).Count }
