# Native proof harness for PR #66 (shared busy flag lifetime): rows R-B66-1/2/3.
# CDP observes the live DOM and dispatches real DOM events; UI Automation drives
# only the native Win32 file dialog, which has no DOM. No backend command is ever
# invoked directly. This script only RECORDS: scripts/b66/parse-run.mjs decides
# the verdict offline, so a run that observed nothing cannot report success.
# Requires a PREBUILT -ExePath; it never builds. PS 5.1, ASCII only, no deps.
# See docs/native-ui-b66-busy.md.
[CmdletBinding()]
param(
    # Not Mandatory on purpose: a missing value must be a clear exit 2, never an
    # interactive prompt that hangs a scarce native lease.
    [string]$ExePath = '', [string]$FixtureProject = '', [string]$RunBase = '',
    [string]$ExpectHead = '', [string]$ExpectBase = 'f9599f189435bb74d08877938a62a81edecca8cb',
    [string]$ProductTree = '', [string]$ProductHead = '',
    [ValidateSet('head', 'base')][string]$Arm = 'head', [int]$CdpPort = 0,
    [int]$DeadlineSec = 900, [int]$WindowSec = 60, [int]$CdpRecvTimeoutSec = 20,
    # There is no 3 s preset: One Tap ships 30/60/90 plus a Custom radio, so a
    # short target is only reachable through Custom plus the number input.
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
# Selectors under test. Each one is validated against the live app in preflight,
# so a wrong guess fails before the measured window instead of inside it.
$TopBar = '.TopBar-actions'; $Status = '.TopBar-status'; $Btn = 'button.Button'
# `.Home` is NOT a screen discriminator: Home, Import, One Tap and no-project
# Studio all use className="Home", so screens are scoped by `.Screen` and told
# apart by their heading.
$Screen = '.Screen'; $StudioSel = '.Studio .Studio-main'
$ClipsSel = '.TimelineClip'; $PlayheadSel = '.TimelinePlayhead'
# The commands carrying no revision token: the ones PR #66 must keep disabled
# while an overlapping refresh settles inside the Open scope.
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
# One JSON object per line, monotonic ms from a single stopwatch. The parser
# requires "ev" and "ms" on every record and blocks the run if either is absent.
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
# Every bounded wait also honours the overall deadline, so a hung phase can never
# sit inside the practical budget and still look like progress.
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
    # A file caught mid-write can refuse the read; that returns '' and the caller
    # skips it, so a transient lock can never look like a new revision.
    try {
        if (Test-Path -LiteralPath $path -PathType Leaf) { return ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash).ToLowerInvariant() }
    } catch {}
    return ''
}
function Get-Head([string]$r) { return ((& git -C $r rev-parse HEAD 2>$null) | Out-String).Trim() }
function Get-Dirty([string]$r) { $o = (& git -C $r status --porcelain 2>$null); if ($null -eq $o) { return 0 }; return @($o).Count }
# Collects the media the fixture references, schema-agnostically, so a fixture
# whose clips are missing is refused before launch instead of failing mid-run.
function Get-MissingMedia([string]$path) {
    $raw = Get-Content -LiteralPath $path -Raw
    $miss = @()
    foreach ($m in [regex]::Matches($raw, '"([^"]+\.mp4)"')) {
        $p = $m.Groups[1].Value -replace '\\\\', '\'
        if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { $miss += $p }
    }
    return $miss
}
# --- UI Automation: the native Win32 dialog only ---------------------------
function Uia-Cond($prop, $val) { return New-Object System.Windows.Automation.PropertyCondition($prop, $val) }
function Dlg-All {
    if (-not $script:appEl) { return @() }
    $w = $script:appEl.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Window)))
    return @($w | Where-Object { $_.Current.ClassName -eq '#32770' })
}
# The file dialog lives inside the app window subtree; a nested OS message box is
# a separate #32770 and must never be mistaken for it.
function Dlg-Window {
    foreach ($w in (Dlg-All)) {
        $mb = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) 'ContentText'))
        if (-not $mb) { return $w }
    }
    return $null
}
function Dlg-WaitOpen([int]$sec) {
    $dl = (Get-Date).AddSeconds($sec)
    while ((Get-Date) -lt $dl) { Guard-Deadline 'Dlg-WaitOpen'; $d = Dlg-Window; if ($d) { return $d }; Start-Sleep -Milliseconds 300 }
    return $null
}
function Dlg-WaitGone([int]$sec) {
    $dl = (Get-Date).AddSeconds($sec)
    while ((Get-Date) -lt $dl) { Guard-Deadline 'Dlg-WaitGone'; if (-not (Dlg-Window)) { return $true }; Start-Sleep -Milliseconds 300 }
    return $false
}
function Dlg-Press($el) {
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
    $h = [IntPtr]$el.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    [void][B66.Win]::Msg($h, 0x00F5, 0, 0)   # BM_CLICK
    return $true
}
function Dlg-Button($dlg, [string]$want) {
    # IDOK=1 / IDCANCEL=2 are stable AutomationIds in every locale; captions are
    # only the fallback, so a localised Windows cannot change behaviour.
    $id = ''
    if ($want -eq 'cancel') { $id = '2' } elseif ($want -eq 'ok') { $id = '1' }
    $all = @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Button')) |
        Where-Object { $_.Current.AutomationId -match '^\d+$' -or $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button })
    foreach ($b in $all) { if ($id -and $b.Current.AutomationId -eq $id -and $b.Current.IsEnabled) { return $b } }
    foreach ($b in $all) { if ($b.Current.Name -match $want) { return $b } }
    return $null
}
function Dlg-FileEdit($dlg) {
    # Open dialogs expose the filename field as AutomationId 1148, Save as 1001.
    foreach ($fid in @('1148', '1001')) {
        $and = New-Object System.Windows.Automation.AndCondition(
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) $fid),
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Edit'))
        $hit = $dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
        if ($hit) { return $hit }
    }
    return $null
}
function Dlg-SetEdit($edit, [string]$path) {
    # The filename field is a Pane without ValuePattern in this Windows build (a
    # fact the accepted A0 harness verified), so it is driven through its HWND
    # with real keystrokes: WM_SETTEXT does not commit the combo text. Bounded
    # retries, each verified by a WM_GETTEXT readback rather than assumed.
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    $leaf = Split-Path -Leaf $path
    for ($i = 1; $i -le 3; $i++) {
        [void][B66.Win]::Msg($h, 0x00B1, 0, -1)   # EM_SETSEL all
        [void][B66.Win]::Msg($h, 0x0102, 8, 0)    # WM_CHAR backspace
        foreach ($ch in $path.ToCharArray()) { [void][B66.Win]::Msg($h, 0x0102, [int]$ch, 0) }
        Start-Sleep -Milliseconds 300
        if (([B66.Win]::GetText($h)) -like ('*' + $leaf + '*')) { return $true }
    }
    return $false
}
# --- WebView2 CDP: read-only observation plus real DOM events ---------------
function CancellationTokenWithTimeout([int]$ms) {
    $cts = New-Object System.Threading.CancellationTokenSource
    $globalMs = ($script:sw.ElapsedMilliseconds - $t0All)
    $rem = ($DeadlineSec * 1000) - $globalMs
    if ($rem -lt 10) { $rem = 10 }
    $minMs = if ($ms -lt $rem) { $ms } else { $rem }
    $cts.CancelAfter($minMs)
    return $cts
}

$script:pendingRecv = $null

function Cdp-Recv($wantId) {
    $dl = (Get-Date).AddSeconds($CdpRecvTimeoutSec)
    while ((Get-Date) -lt $dl) {
        Guard-Deadline 'Cdp-Recv'
        $buf = New-Object byte[] 262144
        $sb = New-Object Text.StringBuilder
        do {
            if (-not $script:pendingRecv) {
                $seg = New-Object ArraySegment[byte](, $buf)
                $cts = CancellationTokenWithTimeout 1000
                $script:pendingRecv = $script:ws.ReceiveAsync($seg, $cts.Token)
            }
            try {
                $script:pendingRecv.Wait(1000) | Out-Null
            } catch {}
            if (-not $script:pendingRecv.IsCompleted) {
                # abort socket and return
                $script:ws.Abort()
                $script:pendingRecv = $null
                throw ('cdp receive timed out waiting for id ' + $wantId)
            }
            $t = $script:pendingRecv
            $script:pendingRecv = $null
            if ($t.IsFaulted -or $t.IsCanceled) {
                $script:ws.Abort()
                throw 'cdp receive task failed or canceled'
            }
            $null = $sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $t.Result.Count))
        } while (-not $t.Result.EndOfMessage)
        $r = $sb.ToString() | ConvertFrom-Json
        if ($r.id -eq $wantId) { return $r }
    }
    throw ('cdp receive timed out waiting for id ' + $wantId)
}
function Eval($js) {
    $script:cdpMid++
    $o = @{ id = $script:cdpMid; method = 'Runtime.evaluate'; params = @{ expression = $js; returnByValue = $true } }
    $b = [Text.Encoding]::UTF8.GetBytes(($o | ConvertTo-Json -Compress -Depth 6))
    $s = New-Object ArraySegment[byte](, $b)
    $cts = CancellationTokenWithTimeout 5000
    try {
        $script:ws.SendAsync($s, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token).Wait() | Out-Null
    } catch {
        $script:ws.Abort()
        throw 'cdp send timed out or failed'
    }
    $r = Cdp-Recv $script:cdpMid
    if ($r.result.exceptionDetails) { throw ('js error: ' + $r.result.exceptionDetails.text) }
    return $r.result.result.value
}
function Dom($js) {
    # A dead app and a missing element both just stop answering; only one is a UI
    # bug, so the two are named apart.
    try { return Eval $js } catch {
        Say ('js eval failed: ' + $_)
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'dom observation' }
        return $null
    }
}
# One bounded round trip returns everything the window needs, so a poll costs a
# single CDP call instead of five.
$JsProbe = @"
(()=>{const s=document.querySelector('$Status');const bar=document.querySelector('$TopBar');const items={};
if(bar){for(const b of bar.querySelectorAll('$Btn')){const n=(b.getAttribute('aria-label')||b.textContent||'').trim();if(n)items[n]=(b.disabled===true);}}
const p=document.querySelector('$PlayheadSel');const h=document.querySelector('$Screen .Home h2');
const scr=[...document.querySelectorAll('$Screen $Btn')];
return JSON.stringify({status:s?s.textContent:'',items:items,clips:document.querySelectorAll('$ClipsSel').length,
playhead_left:p?(p.style.left||''):null,
studio:!!(document.querySelector('$StudioSel')&&document.querySelector('.Studio .Timeline')),
onetap:!!(h&&h.textContent.trim()==='One Tap'),
inflight:scr.some(b=>b.textContent.trim()==='Cancel One Tap'),
blocked:!!document.querySelector('.ErrorBanner')});})()
"@
function Read-Probe {
    $raw = Dom $JsProbe
    if ($null -eq $raw) { return $null }
    try { return ($raw | ConvertFrom-Json) } catch { return $null }
}
function Dom-Click([string]$scope, [string]$label, [string]$phase) {
    # Reads `disabled` in the same expression it clicks in, so a disabled control
    # is reported as refused and never described as pressed.
    $js = ("(()=>{const b=[...document.querySelectorAll('" + $scope + ' ' + $Btn + "')]" +
        ".find(x=>((x.getAttribute('aria-label')||x.textContent||'').trim()==='" + $label + "'));" +
        "if(!b)return 'missing';if(b.disabled===true)return 'disabled';b.click();return 'clicked'})()")
    $key = ('dom_click:' + $label)
    if ($script:activated.ContainsKey($key)) {
        # A second activation could land twice and cannot be attributed, so it is
        # refused and reported rather than retried.
        EvError $phase ('control activated twice, refused: ' + $label) ''
        return 'duplicate'
    }
    $script:activated[$key] = $true
    $r = [string](Dom $js)
    Ev @{ ev = 'action'; phase = $phase; kind = 'dom_click'; target = $label; ok = ($r -eq 'clicked'); detail = $r }
    return $r
}
function Dom-Key([string]$key) {
    $res = Dom ("window.dispatchEvent(new KeyboardEvent('keydown',{key:'" + $key + "',bubbles:true}))")
    $ok = if ($res -eq 'true' -or $res -eq 'false') { $true } else { $false }
    Ev @{ ev = 'action'; phase = 'window'; kind = 'keydown'; target = $key; ok = $ok; detail = [string]$res }
    return $res
}
# Selects Style=Highlight and a Custom target. The radios carry no class, id or
# aria-label, so they are addressed in document order: 0,1 = Style, 2,3,4 =
# 30/60/90 s, 5 = Custom. The number input exists only once Custom is selected
# and is the only one on this screen. React ignores a bare .value assignment on a
# controlled input, so the native setter is used and both events are dispatched.
function Set-Target([int]$seconds) {
    $js = ("(()=>{const r=document.querySelectorAll('" + $Screen + " .Home input[type=radio]');" +
        "if(r.length<6)return 'radios=' + r.length;r[0].click();r[5].click();" +
        "const n=document.querySelector('" + $Screen + " .Home input[type=number]');" +
        "if(!n)return 'no-number-input';" +
        "const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;" +
        "set.call(n,'" + $seconds + "');" +
        "n.dispatchEvent(new Event('input',{bubbles:true}));" +
        "n.dispatchEvent(new Event('change',{bubbles:true}));return 'set:' + n.value})()")
    $r = [string](Dom $js)
    Ev @{ ev = 'action'; phase = 'setup'; kind = 'dom_click'; target = ('target:custom:' + $seconds); ok = ($r -like 'set:*'); detail = $r }
    return $r
}
function Read-Rev([string]$text) { if ($text -match 'rev\s*(\d+)') { return [int]$Matches[1] }; return $null }
function Items-Of($probe) { $h = @{}; foreach ($c in $Controls) { $h[$c] = $probe.items.$c }; return $h }
# --- Preflight: inputs, pins and live selectors, all before the window ------
function Preflight {
    $ok = Gate 'exe_path' ((Test-Path -LiteralPath $ExePath -PathType Leaf) -and ((Split-Path -Leaf $ExePath) -match '^aerodirector(\.exe)?$')) $ExePath
    $ok = (Gate 'cdp_port_free' (($CdpPort -gt 0) -and (Test-PortFree $CdpPort)) ('port ' + $CdpPort)) -and $ok
    $hasFix = Test-Path -LiteralPath $FixtureProject -PathType Leaf
    $ok = (Gate 'fixture_project' $hasFix $FixtureProject) -and $ok
    $miss = @()
    $fc = 'fixture project absent'
    if ($hasFix) { $miss = @(Get-MissingMedia $FixtureProject); $fc = Test-FixtureCache $FixtureProject }
    $ok = (Gate 'fixture_media' ($miss.Count -eq 0) ('missing=' + $miss.Count)) -and $ok
    $ok = (Gate 'fixture_cache' ($fc -like 'ok*') $fc) -and $ok
    if ($ProductTree) {
        $head = Get-Head $ProductTree
        $ok = (Gate 'repo_head' ($head -eq $ProductHead) ('head=' + $head + ' expected=' + $ProductHead)) -and $ok
        $dirty = Get-Dirty $ProductTree
        $ok = (Gate 'clean_tree' ($dirty -eq 0) ('dirty=' + $dirty)) -and $ok
    }
    return (Gate 'script_sha256' ((Get-FileSha $PSCommandPath).Length -eq 64) (Get-FileSha $PSCommandPath)) -and $ok
}
function Launch-App {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ('--remote-debugging-port=' + $CdpPort)
    $script:appProc = Start-Process -FilePath $ExePath -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $script:runRoot 'app-stdout.log') `
        -RedirectStandardError (Join-Path $script:runRoot 'app-stderr.log')
    Ev @{ ev = 'app'; state = 'launched'; pid = $script:appProc.Id; expected = $false }
    $h = [IntPtr]::Zero
    for ($i = 0; $i -lt 40 -and $h -eq [IntPtr]::Zero; $i++) {
        Guard-Deadline 'waiting for the main window'
        Start-Sleep -Milliseconds 500
        $script:appProc.Refresh()
        if ($script:appProc.HasExited) { break }
        $h = $script:appProc.MainWindowHandle
    }
    if ($h -eq [IntPtr]::Zero) { Note-AppExit 'waiting for the main window'; Fatal 'app main window never appeared' }
    [void](Gate 'window_visible' ([B66.Win]::IsWindowVisible($h)) ('hwnd=' + $h))
    Start-Sleep -Seconds 2
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($h)
    $targets = $null; $t1 = $script:sw.ElapsedMilliseconds
    for ($i = 0; $i -lt 20 -and -not $targets; $i++) {
        Guard-Deadline 'waiting for the CDP target'
        $e0 = @($Error).Count
        try {
            $targets = @((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json)
            $targets = @($targets | Where-Object { $_.type -eq 'page' })
        } catch { $targets = $null } finally { $script:knownErrors += (@($Error).Count - $e0) }
    }
    Timing 'cdp_connect' ([int]($script:sw.ElapsedMilliseconds - $t1)) 30000
    if (-not $targets) { Fatal 'WebView2 CDP page target not reachable' }
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $ctsConnect = CancellationTokenWithTimeout 5000
    try {
        $script:ws.ConnectAsync([Uri]$targets[0].webSocketDebuggerUrl, $ctsConnect.Token).Wait() | Out-Null
    } catch {
        Fatal 'CDP connect timed out or failed'
    }
    if ($script:ws.State -ne [System.Net.WebSockets.WebSocketState]::Open) { Fatal 'CDP websocket did not open' }
    [void](Eval 'true')
}
# Validates labels and selectors against the LIVE app, so a wrong guess is a
# preflight failure and never a mid-window surprise that wastes the lease.
function Preflight-Ui {
    $ok = Gate 'native_mode' ((Dom "!!document.querySelector('.ModeChip--native')") -eq $true) '.ModeChip--native'
    $p = Read-Probe
    if ($null -eq $p) { return (Gate 'selectors' $false 'probe returned nothing') -and $ok }
    $names = @($p.items.PSObject.Properties.Name)
    Say ('  topbar controls seen: ' + ($names -join ', '))
    $missing = @($Controls | Where-Object { $names -notcontains $_ })
    $ok = (Gate 'topbar_controls' ($missing.Count -eq 0) ('missing=' + ($missing -join ','))) -and $ok
    # No project is open yet, so the status is the literal no-project text; this
    # proves the status element is readable at all. The rev shape is gated after
    # the fixture is open, because rev only exists once a project is.
    return (Gate 'status_readable' ($p.status -like '*No project open*') $p.status) -and $ok
}
# One Tap silently skips any media whose proxy is not a real file inside the app
# job cache, and needs <proxy>/../../analysis/<stem>.json to exist; if every
# entry is skipped the job fails one_tap_no_media. That is a fixture problem, so
# it is refused here rather than discovered inside a lease.
function Test-FixtureCache([string]$path) {
    try { $doc = (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json) } catch { return 'project.json unreadable' }
    $media = @($doc.media)
    if ($media.Count -eq 0) { return 'no media entries' }
    foreach ($m in $media) {
        if (-not $m.proxy_path) { return 'media entry without proxy_path' }
        if (-not (Test-Path -LiteralPath $m.proxy_path -PathType Leaf)) { return 'proxy_path is not an existing file' }
        $dir = [System.IO.Path]::GetDirectoryName([System.IO.Path]::GetDirectoryName($m.proxy_path))
        $stem = [System.IO.Path]::GetFileNameWithoutExtension($m.proxy_path)
        $rep = [System.IO.Path]::Combine($dir, 'analysis', ($stem + '.json'))
        if (-not (Test-Path -LiteralPath $rep -PathType Leaf)) { return 'analysis report missing next to the proxy' }
    }
    if (-not $doc.core.frame_rate) { return 'core.frame_rate absent' }
    return ('ok rate=' + $doc.core.frame_rate + ' media=' + $media.Count)
}
function Open-FixtureProject {
    if ((Dom-Click $Screen 'Open Project' 'setup') -ne 'clicked') { EvError 'setup' 'Open Project was not clickable' ''; return $false }
    $t0 = $script:sw.ElapsedMilliseconds
    $dlg = Dlg-WaitOpen 25
    Ev @{ ev = 'dialog'; phase = 'setup'; state = $(if ($dlg) { 'open' } else { 'absent' }) }
    if (-not $dlg) { EvError 'setup' 'native open dialog did not appear' ''; return $false }
    $edit = Dlg-FileEdit $dlg
    $cb = Dlg-Button $dlg 'cancel'
    if (-not $edit -or -not (Dlg-SetEdit $edit $FixtureProject)) {
        if ($cb) { [void](Dlg-Press $cb) }
        [void](Dlg-WaitGone 15)
        EvError 'setup' 'could not set the fixture path in the dialog' ''
        return $false
    }
    $ob = Dlg-Button $dlg 'ok'
    if (-not $ob -or -not (Dlg-Press $ob)) { EvError 'setup' 'dialog OK button unavailable' ''; return $false }
    $gone = Dlg-WaitGone 20
    Ev @{ ev = 'dialog'; phase = 'setup'; state = 'gone' }
    Ev @{ ev = 'action'; phase = 'setup'; kind = 'dialog_complete'; target = 'Open'; ok = $gone }
    Timing 'fixture_open' ([int]($script:sw.ElapsedMilliseconds - $t0)) 60000
    return $gone
}
function Select-Own-Cleanup {
    param(
        [System.Collections.IEnumerable]$Candidates,
        [int]$RootId,
        [datetime]$RootStart,
        [string]$CdpPort
    )
    $mine = @()
    $foreign = @()
    if (-not $RootId -or $RootId -le 0 -or $RootStart -eq [datetime]::MinValue) {
        return @{ mine = $mine; foreign = $foreign }
    }
    $marker = ('remote-debugging-port=' + $CdpPort + '(?!\d)')
    $tree = @{}
    foreach ($c in $Candidates) {
        $pid_ = [int]$c.ParentProcessId
        if (-not $tree.ContainsKey($pid_)) { $tree[$pid_] = @() }
        $tree[$pid_] += $c
    }
    $owned = @{}
    $owned[$RootId] = $true
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue($RootId)
    while ($queue.Count -gt 0) {
        $curr = $queue.Dequeue()
        if ($tree.ContainsKey($curr)) {
            foreach ($child in $tree[$curr]) {
                if ($child.CreationDate -ge $RootStart) {
                    $cid = [int]$child.ProcessId
                    $owned[$cid] = $true
                    $queue.Enqueue($cid)
                }
            }
        }
    }
    foreach ($c in $Candidates) {
        if ($c.CommandLine -match $marker) {
            if ($owned.ContainsKey([int]$c.ProcessId)) {
                $mine += $c
            } else {
                $foreign += $c
            }
        }
    }
    return @{ mine = $mine; foreign = $foreign }
}
function Cleanup {
    try {
        if ($script:appProc) {
            if (App-Alive) {
                try { [void]$script:appProc.CloseMainWindow() } catch {}
                Start-Sleep -Seconds 3
                $script:appProc.Refresh()
                if (-not $script:appProc.HasExited) { $script:appProc.Kill(); Say 'app process killed' } else { Say 'app closed cleanly' }
            } else { Note-AppExit 'before cleanup (already exited)' }
        }
        Start-Sleep -Seconds 1
        # Ownership: a candidate is stopped only when it BOTH carries this run's
        # unique port marker AND descends from this run's own app process. The
        # tree walk starts at $script:appProc and rejects any child created
        # before the root, so a reused PID can never be claimed; the trailing
        # marker boundary keeps port 946 from matching 9461. Same-port
        # processes outside the tree are foreign: counted, left running, and
        # never stopped. Without a root (no launch) nothing is ever stopped.
        $flt = "Name='aerodirector.exe' OR Name='msedgewebview2.exe'"
        $e0 = @($Error).Count
        $mine = @()
        $foreign = @()
        if ($script:appProc) {
            $rootId = -1
            $rootStart = [datetime]::MinValue
            try { $rootId = $script:appProc.Id; $rootStart = $script:appProc.StartTime } catch {}
            $candidates = @(Get-CimInstance Win32_Process -Filter $flt -ErrorAction SilentlyContinue)
            $res = Select-Own-Cleanup -Candidates $candidates -RootId $rootId -RootStart $rootStart -CdpPort $CdpPort
            $mine = $res.mine
            $foreign = $res.foreign
        }
        foreach ($m in $mine) { Stop-Process -Id $m.ProcessId -Force -ErrorAction SilentlyContinue }
        $all = @(Get-CimInstance Win32_Process -Filter $flt -ErrorAction SilentlyContinue)
        $script:knownErrors += (@($Error).Count - $e0)
        $tf = ($foreign.Count -gt 0)
        Ev @{ ev = 'cleanup'; killed_matching_port = $mine.Count; killed_other = 0; touched_foreign = $tf; unrelated_left_running = ($all.Count - $mine.Count - $foreign.Count) }
        Say ('cleanup: stopped ' + $mine.Count + ' owned, skipped ' + $foreign.Count + ' foreign, left ' + ($all.Count - $mine.Count - $foreign.Count) + ' unrelated alone')
        if ($CleanRunDir -and (Test-Path -LiteralPath $script:runRoot)) {
            # Only this run's own subdirectory is ever removed; logs and events stay.
            Get-ChildItem -LiteralPath $script:runRoot -Directory | Where-Object { $_.Name -eq 'project' } |
                Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        }
    } catch { Say ('cleanup error: ' + $_) }
}
# Steps 2-8 of the accepted plan. Records only; the parser decides the rows.
function Run-Window {
    # project_writes is a SAMPLING measure: distinct fixture hashes observed minus
    # the initial one. It is not a kernel write count.
    $seen = @((Get-FileSha $FixtureProject))
    # Generate is disabled exactly when submitBlockReason is not null (no native
    # project, no media, a job already active, or a submission in flight). Read
    # that before clicking so a blocked precondition is named, not guessed.
    $pre = Read-Probe
    if ($null -eq $pre -or -not $pre.onetap) { EvError 'setup' 'the One Tap screen was not up before Generate' 'R-B66-1'; return }
    if ($pre.blocked) { EvError 'setup' 'an ErrorBanner is up, so Generate is blocked by submitBlockReason' 'R-B66-1'; return }
    if ((Dom-Click $Screen 'Generate' 'setup') -ne 'clicked') {
        EvError 'setup' 'Generate was not clickable, so no generation is in flight' 'R-B66-1'; return
    }
    $inflight = $false
    for ($i = 0; $i -lt 30 -and -not $inflight; $i++) {
        Guard-Deadline 'waiting for the generation to start'
        Start-Sleep -Milliseconds 400
        $p = Read-Probe
        # A generation does NOT go through run(), so `busy` stays false and the
        # status line keeps showing the real status, not Working. The in-flight
        # oracle is therefore the Cancel One Tap button, which is rendered only
        # while the job is non-terminal.
        if ($p -and $p.inflight) { $inflight = $true }
    }
    if (-not $inflight) { EvError 'setup' 'the generation never became in flight, so there is no window to measure' 'R-B66-1'; return }
    # Open is gated on `busy`, not `generationBusy`, so it must be enabled now. If
    # it is not, the overlap is unreachable and no row may be claimed.
    $p = Read-Probe
    if ($null -eq $p -or $p.items.'Open' -ne $false) {
        EvError 'window' ('TopBar Open was not enabled during the generation: ' + $p.items.'Open') 'R-B66-1'; return
    }
    $t1 = $script:sw.ElapsedMilliseconds
    $clicked = $null
    $t1 = $script:sw.ElapsedMilliseconds
    $jsClickOpen = ("(()=>{const b=[...document.querySelectorAll('" + $TopBar + " " + $Btn + "')].find(x=>((x.getAttribute('aria-label')||x.textContent||'').trim()==='Open'));" +
        "if(!b)return JSON.stringify({res:'missing'});if(b.disabled===true)return JSON.stringify({res:'disabled'});b.click();" + 
        "const h=document.querySelector('.Screen .Home h2'); const scr=[...document.querySelectorAll('.Screen button')];" +
        "return JSON.stringify({res:'clicked'," + 
        "onetap:!!(h&&h.textContent.trim()==='One Tap')," +
        "inflight:scr.some(b=>b.textContent.trim()==='Cancel One Tap')," +
        "studio:!!(document.querySelector('.ModeChip--native')&&document.querySelector('.Studio .Timeline'))" +
        "});})()")
    $rOpen = Dom $jsClickOpen | ConvertFrom-Json
    $clicked = if ($rOpen) { $rOpen.res } else { 'error' }
    Ev @{ ev = 'action'; phase = 'window'; kind = 'dom_click'; target = 'Open'; ok = ($clicked -eq 'clicked'); detail = $clicked }
    if ($clicked -eq 'clicked') {
        Ev @{ ev = 'probe'; phase = 'window'; onetap = $rOpen.onetap; inflight = $rOpen.inflight; studio = $rOpen.studio; dialog_present = $false; open_ms = $t1; ms = $script:sw.ElapsedMilliseconds }
    }
    
    $dlg = Dlg-WaitOpen 25
    Timing 'dialog_open' ([int]($script:sw.ElapsedMilliseconds - $t1)) 30000
    Ev @{ ev = 'dialog'; phase = 'window'; state = $(if ($dlg) { 'open' } else { 'absent' }) }
    if ($clicked -ne 'clicked' -or -not $dlg) { EvError 'window' 'the measured Open dialog never came up, so no overlap exists' 'R-B66-1'; return }
    
    # Witness probe with dialog present
    $witnessP = Read-Probe
    if ($witnessP) {
        Ev @{ ev = 'probe'; phase = 'window'; onetap = $witnessP.onetap; inflight = $witnessP.inflight; studio = $witnessP.studio; dialog_present = $true; ms = $script:sw.ElapsedMilliseconds }
    }
    Say 'measured window open: dialog up while the generation still runs'
    $navSeen = $false; $reads = 0; $keysSent = 0; $firstRead = -1
    $t2 = $script:sw.ElapsedMilliseconds
    $winDl = (Get-Date).AddSeconds($WindowSec)
    while ((Get-Date) -lt $winDl) {
        Guard-Deadline 'measured window poll'
        $p = Read-Probe
        # dialog_present is sampled in the same iteration as the DOM read, so the
        # oracle and the control state describe one instant.
        $present = [bool](Dlg-Window)
        if ($null -eq $p) { Start-Sleep -Milliseconds 450; continue }
        if (-not $navSeen -and $p.studio) {
            $navSeen = $true
            $from = if ($p.onetap) { 'OneTap' } else { 'Studio' }
            Ev @{ ev = 'nav'; from = $from; to = 'Studio'; dialog_present = $present }
            Ev @{ ev = 'plan_applied'; clips = $p.clips }
            Say ('  One Tap to Studio jump observed; dialog still present: ' + $present)
        }
        if ($navSeen) {
            Ev @{ ev = 'controls'; scope = $TopBar; dialog_present = $present; items = (Items-Of $p) }
            Ev @{ ev = 'timeline_mark'; clips = $p.clips; playhead_left = $p.playhead_left }
            $reads++
            if ($firstRead -lt 0) { $firstRead = $script:sw.ElapsedMilliseconds }
            # Edit keys go in only after the jump: that is the interval in which
            # base would have re-enabled them and head must not. With a single
            # 144-frame clip at 48/1 the manual grid equals the whole clip, so
            # `s` can never split (the playhead only rests at 0 or clipEnd) and
            # `,` at playhead 0 clamps to 0. `.` is the one key with an
            # observable effect: it moves the playhead to clipEnd, which renders
            # `.TimelinePlayhead` with an inline left. That is the differential.
            if ($keysSent -eq 0) {
                Dom-Key '.' | Out-Null
                $keysSent = 2
                Start-Sleep -Milliseconds 60
            }
            $sha = Get-FileSha $FixtureProject
            if ($sha -and ($seen -notcontains $sha)) { $seen += $sha }
            if ($reads -ge 3 -and ($script:sw.ElapsedMilliseconds - $firstRead) -ge 2000 -and $keysSent -ge 2) { break }
        }
        Start-Sleep -Milliseconds 450
    }
    Timing 'window_poll' ([int]($script:sw.ElapsedMilliseconds - $t2)) ($WindowSec * 1000)
    if (-not $navSeen) { Say 'no jump inside the window deadline; the parser decides P0-prime from the events' }
    # Cancel, never complete: project_open calls jobs.cancel_all(), which would
    # destroy the very overlap this run exists to measure.
    $t3 = $script:sw.ElapsedMilliseconds
    $d2 = Dlg-Window
    $cb = $null
    if ($d2) { $cb = Dlg-Button $d2 'cancel' }
    $pressed = $false
    if ($cb) { try { $pressed = Dlg-Press $cb } catch { $pressed = $false } }
    $gone = Dlg-WaitGone 20
    Timing 'dialog_cancel' ([int]($script:sw.ElapsedMilliseconds - $t3)) 25000
    Ev @{ ev = 'action'; phase = 'window'; kind = 'dialog_cancel'; target = 'Cancel'; ok = ($pressed -and $gone) }
    Ev @{ ev = 'dialog'; phase = 'window'; state = $(if ($gone) { 'gone' } else { 'still_open' }) }
    if (-not ($pressed -and $gone)) { EvError 'window' 'the measured dialog could not be cancelled' 'R-B66-3' }
    
    if (-not $navSeen) {
        $navDl = (Get-Date).AddSeconds(5)
        while ((Get-Date) -lt $navDl) {
            $pNav = Read-Probe
            if ($pNav -and $pNav.studio) {
                $navSeen = $true
                $from = if ($pNav.onetap) { 'OneTap' } else { 'Studio' }
                Ev @{ ev = 'nav'; from = $from; to = 'Studio'; dialog_present = $false }
                Ev @{ ev = 'plan_applied'; clips = $pNav.clips }
                break
            }
            Start-Sleep -Milliseconds 200
        }
    }
    Start-Sleep -Milliseconds 800
    $p = Read-Probe
    if ($null -ne $p) { Ev @{ ev = 'controls'; scope = $TopBar; dialog_present = [bool](Dlg-Window); items = (Items-Of $p) } }
    Start-Sleep -Milliseconds 400
    $p2 = Read-Probe
    $shaF = Get-FileSha $FixtureProject
    if ($shaF -and ($seen -notcontains $shaF)) { $seen += $shaF }
    if ($null -eq $p2) { EvError 'after' 'no final observation could be read' 'R-B66-3'; return }
    $stem = [System.IO.Path]::GetFileNameWithoutExtension($FixtureProject)
    Ev @{
        ev = 'final'; rev = (Read-Rev $p2.status); clips = $p2.clips; status_text = $p2.status
        same_project = ($p2.status -like ('*' + $stem + '*')); project_writes = ($seen.Count - 1)
    }
}
# --- driver ----------------------------------------------------------------
$script:runRoot = Join-Path $RunBase ('run-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $PID)
$missing = @()
if (-not $ExePath) { $missing += 'ExePath' }
if (-not $FixtureProject) { $missing += 'FixtureProject' }
if (-not $RunBase) { $missing += 'RunBase' }
if (-not $ExpectHead) { $missing += 'ExpectHead' }
if ($CdpPort -le 0) { $missing += 'CdpPort' }
if ($ExpectHead -notmatch '^[0-9a-f]{40}$' -or $ExpectBase -notmatch '^[0-9a-f]{40}$') { $missing += 'ExpectHead/ExpectBase (full 40-hex)' }
if ($missing.Count -gt 0) { Say ('missing or invalid parameter(s): ' + ($missing -join ', ')); exit 2 }
foreach ($v in @($ExePath, $FixtureProject, $RunBase, $repo)) {
    if ($v -match ' ') { Say 'paths with spaces are not supported by this harness'; exit 2 }
}
New-Item -ItemType Directory -Force -Path $script:runRoot | Out-Null
$script:logPath = Join-Path $script:runRoot 'run.log'
$script:eventsPath = Join-Path $script:runRoot 'events.jsonl'
Ev @{
    ev = 'run_start'; arm = $Arm; head = if ($ProductTree) { Get-Head $ProductTree } else { 'unknown' };
    base = $ExpectBase; script_sha256 = (Get-FileSha $PSCommandPath)
    dirty = if ($ProductTree) { Get-Dirty $ProductTree } else { 0 };
    exe_kind = 'supplied'; exe_sha256 = (Get-FileSha $ExePath); cdp_port = $CdpPort; run_root = $script:runRoot; deadline_sec = $DeadlineSec
}
Say ('b66 busy-overlap harness start arm=' + $Arm + ' port=' + $CdpPort)
$t0All = $script:sw.ElapsedMilliseconds
try {
    if (-not (Preflight)) { Fatal 'preflight validation failed; nothing was launched' }
    Launch-App
    if (-not (Preflight-Ui)) { Fatal 'live UI preflight failed; the measured window was never entered' }
    if (-not (Open-FixtureProject)) { Fatal 'the fixture project could not be opened' }
    Start-Sleep -Seconds 2
    $b0 = Read-Probe
    if ($null -eq $b0) { Fatal 'baseline probe failed' }
    Ev @{ ev = 'baseline'; tag = 'b0'; rev = (Read-Rev $b0.status); clips = $b0.clips; status_text = $b0.status; project_sha256 = (Get-FileSha $FixtureProject) }
    $stem = [System.IO.Path]::GetFileNameWithoutExtension($FixtureProject)
    [void](Gate 'project_identifiable' ($b0.status -like ('*' + $stem + '*')) 'status must carry the project name')
    [void](Gate 'timeline_empty' ($b0.clips -eq 0) ('clips=' + $b0.clips))
    [void](Gate 'status_shape' ($null -ne (Read-Rev $b0.status)) $b0.status)
    # openProject never navigates, so the app is still on Home and One Tap is an
    # unconditional button there. Studio has no One Tap control at this SHA.
    if ((Dom-Click $Screen 'One Tap' 'setup') -ne 'clicked') { Fatal 'One Tap was not reachable from Home' }
    $on = $false
    for ($i = 0; $i -lt 20 -and -not $on; $i++) {
        Guard-Deadline 'waiting for the One Tap screen'
        Start-Sleep -Milliseconds 300
        $q = Read-Probe
        if ($q -and $q.onetap) { $on = $true }
    }
    if (-not $on) { Fatal 'the One Tap screen never came up' }
    $tr = Set-Target $TargetSeconds
    if ($tr -notlike 'set:*') { Fatal ('the custom target could not be set: ' + $tr) }
    Run-Window
} catch {
    EvError 'harness' ([string]$_) ''
    Say ('harness aborted: ' + $_)
} finally {
    Cleanup
    # A green assertion count can hide non-terminating PowerShell errors, so the
    $unexpectedErrs = @($Error).Count - $script:knownErrors
    if ($unexpectedErrs -lt 0) { $unexpectedErrs = 0 }
    Ev @{ ev = 'run_end'; failures = $script:failures; elapsed_ms = ($script:sw.ElapsedMilliseconds - $t0All); ps_error_records = $unexpectedErrs }
    Say ('failures=' + $script:failures + ' ps_error_records=' + $unexpectedErrs + ' events=' + $script:seq)
    Say ('events: ' + $script:eventsPath)
    Say 'verdict is decided offline: node scripts/b66/parse-run.mjs --events <run>/events.jsonl ...'
}
if ($script:failures -gt 0) { exit 1 }
exit 0
