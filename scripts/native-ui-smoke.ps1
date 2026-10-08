# Native Windows UI smoke for the real Tauri AeroDirector shell.
# Drives the actual user UI end to end: UI Automation presses app buttons and
# the native Win32 file dialogs; the WebView2 CDP endpoint observes the live
# DOM (read-only asserts) and dispatches real DOM events into the real React
# handlers. Never invokes backend commands directly; never takes screenshots.
# See docs/native-ui-smoke.md. Windows PowerShell 5.1; no new dependencies.
[CmdletBinding()]
param(
    # Optional prebuilt aerodirector.exe; skips the build phase (validated).
    [string]$ExePath = '',
    # WebView2 CDP port for this run; must be free.
    [int]$CdpPort = 9331,
    # Evidence root; defaults to a unique timestamped run directory under
    # C:\dev\aerodirector-reviews\a0-native-ui-smoke-harness.
    [string]$RunRoot = '',
    # Delete synthetic media, project and exports after the run (logs kept).
    [switch]$CleanRunDir,
    # Cargo target dir override (defaults to <repo>\target-windows, unique to
    # this worktree; never shared with another task).
    [string]$TargetDir = ''
)

$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$repo = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $RunRoot) {
    $RunRoot = "C:\dev\aerodirector-reviews\a0-native-ui-smoke-harness\run-$stamp"
}
if ($RunRoot -match ' ' -or $ExePath -match ' ' -or $TargetDir -match ' ' -or $repo -match ' ') {
    # The cmd.exe wrappers below do not quote paths; keep run paths flat.
    Write-Host 'paths with spaces are not supported by this harness'
    exit 2
}
$runMedia = Join-Path $RunRoot 'media'
$runExport = Join-Path $RunRoot 'export'
$runProject = Join-Path $RunRoot 'project'
$script:logPath = Join-Path $RunRoot 'run.log'
$script:summaryPath = Join-Path $RunRoot 'run-summary.json'
$script:failures = 0
$script:hadError = $false
$script:obs = [ordered]@{}
$script:appProc = $null
$script:appHandle = [IntPtr]::Zero
$script:appEl = $null
$script:ws = $null
$script:tok = [System.Threading.CancellationToken]::None
$script:cdpMid = 0

function Say($m) {
    $line = [string]$m
    Write-Host $line
    if ($script:logPath) { Add-Content -LiteralPath $script:logPath -Value $line -Encoding UTF8 }
}
function Fail($msg) {
    $script:failures++
    Say ("FAIL: " + $msg)
}
function Assert($cond, $name) {
    if ($cond) { Say ("PASS: " + $name) } else { Fail $name }
    return [bool]$cond
}
function Fatal($msg) {
    Fail ("FATAL: " + $msg)
    throw $msg
}

function Get-RepoHead {
    # Resolve HEAD without git.exe: the worktree .git file carries a WSL path.
    $dot = Join-Path $repo '.git'
    $gd = $dot
    if (Test-Path -LiteralPath $dot -PathType Leaf) {
        $gd = (Get-Content -LiteralPath $dot -Raw).Trim()
        $gd = $gd -replace '^gitdir:\s*', '' -replace '^/mnt/c/', 'C:\' -replace '/', '\'
    }
    $headFile = Join-Path $gd 'HEAD'
    if (-not (Test-Path -LiteralPath $headFile)) { return 'unknown' }
    $head = (Get-Content -LiteralPath $headFile -Raw).Trim()
    if (-not $head.StartsWith('ref: ')) { return $head }
    $ref = $head.Substring(5).Trim()
    $common = $gd
    $commonFile = Join-Path $gd 'commondir'
    if (Test-Path -LiteralPath $commonFile) {
        $common = [System.IO.Path]::GetFullPath((Join-Path $gd ((Get-Content -LiteralPath $commonFile -Raw).Trim())))
    }
    $loose = Join-Path $common ($ref -replace '/', '\')
    if (Test-Path -LiteralPath $loose) { return (Get-Content -LiteralPath $loose -Raw).Trim() }
    $packed = Join-Path $common 'packed-refs'
    if (Test-Path -LiteralPath $packed) {
        $hit = Select-String -LiteralPath $packed -Pattern ('^([0-9a-f]{40}) ' + $ref) -ErrorAction SilentlyContinue
        if ($hit) { return $hit.Matches[0].Groups[1].Value }
    }
    return 'unknown'
}

function Test-PortFree([int]$port) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $port); return $false }
    catch { return $true }
    finally { $c.Dispose() }
}

function Invoke-Cmd([string]$commandLine, [string]$logFile) {
    # External tools run through cmd.exe with full redirection so cargo, pnpm
    # and ffmpeg stderr never trip PowerShell error handling. Paths must not
    # contain spaces (checked above).
    $full = $commandLine + ' > ' + $logFile + ' 2>&1'
    cmd.exe /d /c $full | Out-Null
    return $LASTEXITCODE
}

# --- UI Automation helpers -------------------------------------------------

function Uia-Cond($prop, $val) {
    return New-Object System.Windows.Automation.PropertyCondition($prop, $val)
}
function Uia-ByName($root, $name) {
    return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::NameProperty) $name))
}
function Uia-Invoke($root, $name, [int]$timeoutSec = 20) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $last = 'not found'
    while ((Get-Date) -lt $deadline) {
        $e = Uia-ByName $root $name
        if ($e) {
            try {
                $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                Say ("uia invoke: " + $name)
                return $true
            } catch { $last = [string]$_ }
        }
        Start-Sleep -Milliseconds 400
    }
    Fail ("UIA invoke failed: '" + $name + "' (" + $last + ")")
    return $false
}

function Dlg-Window {
    # The Win32 file dialog is hosted inside the app window UIA subtree.
    $wins = $script:appEl.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Window)))
    foreach ($w in $wins) { if ($w.Current.ClassName -eq '#32770') { return $w } }
    return $null
}
function Dlg-WaitOpen([int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $d = Dlg-Window
        if ($d) { return $d }
        Start-Sleep -Milliseconds 400
    }
    return $null
}
function Dlg-WaitGone([int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Dlg-Window)) { return $true }
        Start-Sleep -Milliseconds 400
    }
    return $false
}
function Dlg-Buttons($dlg) {
    return @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Button))))
}
function Dlg-Button($dlg, $regex) {
    foreach ($b in (Dlg-Buttons $dlg)) { if ($b.Current.Name -match $regex) { return $b } }
    return $null
}
function Dlg-InvokeButton($dlg, $regex) {
    $b = Dlg-Button $dlg $regex
    if (-not $b) { Fail ("dialog button not found: " + $regex); return $false }
    try {
        $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Say ("dialog button: '" + $b.Current.Name + "'")
        return $true
    } catch { Fail ("dialog button invoke failed: " + $regex); return $false }
}
function Dlg-FileEdit($dlg) {
    # Localized names are matched by ASCII regex prefixes only (PS 5.1 reads
    # this file as ANSI when it has no BOM, so it must stay pure ASCII).
    $edits = @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Edit))))
    foreach ($e in $edits) { Say ("  dialog edit: '" + $e.Current.Name + "'") }
    foreach ($e in $edits) { if ($e.Current.Name -match '^N.zov|^File name|^Filename') { return $e } }
    $fallback = $null
    foreach ($e in $edits) {
        $p = $null
        if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { $fallback = $e }
    }
    return $fallback
}
function Dlg-ReadEdit($edit) {
    $p = $null
    if (-not $edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return '' }
    return [string]$p.Current.Value
}
function Dlg-SetEdit($edit, $path) {
    $p = $null
    if (-not $edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return $false }
    $p.SetValue($path)
    $leaf = Split-Path -Leaf $path
    return ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*'))
}

function Pick-File([string]$path, [string]$kind, [string]$expectDefault) {
    # kind: 'open', 'save' or 'cancel'. Returns $true only when the native
    # dialog was engaged by UIA and is fully closed afterwards.
    $dlg = Dlg-WaitOpen 25
    if (-not $dlg) { Fail 'native file dialog did not open'; return $false }
    if ($kind -ne 'cancel') {
        $edit = Dlg-FileEdit $dlg
        if (-not $edit) {
            Fail 'native dialog filename edit not found'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $def = Dlg-ReadEdit $edit
        Say ("  dialog default name: '" + $def + "'")
        if ($expectDefault) {
            [void](Assert ($def -like ('*' + $expectDefault + '*')) ("dialog default name contains '" + $expectDefault + "'"))
        }
        if (-not (Dlg-SetEdit $edit $path)) {
            Fail 'native dialog filename could not be set'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $primary = '^Otvor|^Open$'
        if ($kind -eq 'save') { $primary = '^Ulo|^Save$' }
        if (-not (Dlg-InvokeButton $dlg $primary)) { return $false }
        # Windows may raise its own replace-confirmation for existing files.
        $dlgHandle = $dlg.Current.NativeWindowHandle
        $deadline = (Get-Date).AddSeconds(8)
        while ((Get-Date) -lt $deadline) {
            $w = Dlg-Window
            if ($w -and ($w.Current.NativeWindowHandle -ne $dlgHandle)) {
                Say '  nested OS confirm dialog detected'
                $pick = $null
                foreach ($b in (Dlg-Buttons $w)) {
                    if ($b.Current.Name -notmatch '^(Zru|Cancel|Storno|Nie|No$)') { $pick = $b; break }
                }
                if ($pick) {
                    try {
                        $pick.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                        Say ("  confirm button: '" + $pick.Current.Name + "'")
                    } catch { Fail 'nested confirm invoke failed' }
                } else { Fail 'nested confirm button not found' }
                break
            }
            if (-not $w) { break }
            Start-Sleep -Milliseconds 300
        }
    } else {
        if (-not (Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')) { return $false }
    }
    return (Assert (Dlg-WaitGone 15) 'native file dialog closed')
}

# --- WebView2 CDP helpers (read-only DOM observation + real DOM events) ----

function Cdp-Send($obj) {
    $j = $obj | ConvertTo-Json -Compress -Depth 6
    $b = [Text.Encoding]::UTF8.GetBytes($j)
    $s = New-Object ArraySegment[byte](,$b)
    $script:ws.SendAsync($s, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $script:tok).Wait() | Out-Null
}
function Cdp-Recv($wantId) {
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $buf = New-Object byte[] 262144
        $sb = New-Object Text.StringBuilder
        do {
            $seg = New-Object ArraySegment[byte](,$buf)
            $t = $script:ws.ReceiveAsync($seg, $script:tok)
            $t.Wait() | Out-Null
            $null = $sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $t.Result.Count))
        } while (-not $t.Result.EndOfMessage)
        $r = $sb.ToString() | ConvertFrom-Json
        if ($r.id -eq $wantId) { return $r }
    }
    throw ("cdp timeout waiting for id " + $wantId)
}
function Cdp($method, $params) {
    $script:cdpMid++
    $o = @{ id = $script:cdpMid; method = $method }
    if ($params) { $o.params = $params }
    Cdp-Send $o
    return (Cdp-Recv $script:cdpMid)
}
function Eval($js) {
    $r = Cdp 'Runtime.evaluate' @{ expression = $js; returnByValue = $true }
    if ($r.result.exceptionDetails) { throw ("js error: " + $r.result.exceptionDetails.text) }
    return $r.result.result.value
}
function Dom($js) {
    try { return Eval $js } catch { Say ("js eval failed: " + $_); return $null }
}
function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 500) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try { $v = Eval $jsBool } catch { $v = $false }
        if ($v -eq $true) { return $true }
        Start-Sleep -Milliseconds $intervalMs
    }
    return $false
}
function Status-Text { return (Dom "(()=>{const s=document.querySelector('.TopBar-status');return s?s.textContent:''})()") }

# --- Real UI interactions through the live DOM ----------------------------

function Dom-ClickMedia([int]$index) {
    return (Dom ("(()=>{const i=[...document.querySelectorAll('.MediaItem')][" + $index + "];if(!i)return 'missing';i.click();return 'clicked'})()"))
}
function Dom-PressAppendKey {
    # The Source Monitor append control is a real window keydown handler.
    return (Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE',bubbles:true}))")
}
function Dom-ClickModalRadio([int]$index) {
    return (Dom ("(()=>{const r=[...document.querySelectorAll('.Modal input[type=radio]')][" + $index + "];if(!r)return 'missing';r.click();return 'clicked'})()"))
}
function Dom-ClickModalCheckbox {
    return (Dom "(()=>{const c=document.querySelector('.Modal input[type=checkbox]');if(!c)return 'missing';c.click();return 'clicked'})()")
}
function Dom-ClickModalButton([string]$text) {
    return (Dom ("(()=>{const b=[...document.querySelectorAll('.Modal button')].find(b=>b.textContent.trim()==='" + $text + "');if(!b)return 'missing';b.click();return 'clicked'})()"))
}
function Import-JobId {
    $v = Dom "(()=>{const m=document.body.innerText.match(/Import Job (\d+)/);return m?Number(m[1]):0})()"
    if ($null -eq $v) { return 0 }
    return [int]$v
}
function Import-WaitDone([int]$afterId, [int]$timeoutSec) {
    # A new job id plus the Done line proves THIS import, not a stale one.
    $js = ("(()=>{const t=document.body.innerText;const m=t.match(/Import Job (\d+)/);" +
        "const id=m?Number(m[1]):0;return id>" + $afterId + "&&/Import Job \d+ - Done/.test(t)&&/Imported \d+ files/.test(t)})()")
    return (DomWait $js $timeoutSec)
}
function Import-Snapshot {
    return (Dom "(()=>{const t=document.body.innerText;const j=t.match(/Import Job (\d+) - (\w+)/);const n=t.match(/Imported (\d+) files/);return JSON.stringify({job:j?j[0]:'none',imported:n?n[1]:'0'})})()")
}
function Export-WaitTerminal([int]$timeoutSec) {
    $js = "(()=>{const t=document.body.innerText;if(t.includes('Export completed! Saved to:'))return 'done';if(t.includes('output_exists'))return 'refused';return 'wait'})()"
    return (DomWait $js $timeoutSec)
}
function Preview-Guard-Snapshot {
    return (Dom "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');const p=m.length>1?m[1].innerText:'';return JSON.stringify({text:p,videos:document.querySelectorAll('video').length})})()")
}
function Media-Bin-Snapshot {
    return (Dom "JSON.stringify([...document.querySelectorAll('.MediaItem')].map(m=>({t:(m.querySelector('.MediaItem-title')||{textContent:''}).textContent,thumb:getComputedStyle(m.querySelector('.MediaItem-thumb')).backgroundImage!=='none'})))")
}

function Probe-Video([string]$path, [string]$factsFile) {
    $code = Invoke-Cmd ('ffprobe -v error -count_frames -show_entries stream=width,height,nb_read_frames -of json ' + $path) $factsFile
    if ($code -ne 0) { return $null }
    try {
        $j = (Get-Content -LiteralPath $factsFile -Raw | ConvertFrom-Json).streams | Where-Object { $_.width } | Select-Object -First 1
        return @{ width = [int]$j.width; height = [int]$j.height; frames = [int]($j.nb_read_frames -as [int]) }
    } catch { return $null }
}

function Cleanup {
    try {
        if ($script:appProc) {
            $script:appProc.Refresh()
            if (-not $script:appProc.HasExited) {
                try { [void]$script:appProc.CloseMainWindow() } catch {}
                Start-Sleep -Seconds 3
                $script:appProc.Refresh()
                if (-not $script:appProc.HasExited) { $script:appProc.Kill(); Say 'app process killed' } else { Say 'app process closed cleanly' }
            } else { Say 'app process already exited' }
        }
        Start-Sleep -Seconds 1
        # Only processes this run launched carry its unique CDP port marker.
        $left = @(Get-CimInstance Win32_Process -Filter "Name='aerodirector.exe' OR Name='msedgewebview2.exe'" |
            Where-Object { $_.CommandLine -match ('remote-debugging-port=' + $CdpPort) })
        foreach ($l in $left) {
            Say ("stopping owned leftover proc " + $l.ProcessId + ' (' + $l.Name + ')')
            Stop-Process -Id $l.ProcessId -Force -ErrorAction SilentlyContinue
        }
        $script:obs['owned_leftovers_after_cleanup'] = $left.Count
        if ($CleanRunDir) {
            foreach ($d in @($runMedia, $runProject, $runExport)) {
                if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }
            }
            Say 'cleaned run temp subdirectories (logs and summaries kept)'
        }
    } catch { Say ("cleanup error: " + $_) }
}

# --- Main flow -------------------------------------------------------------

function Main-Flow {
    Say ("native-ui-smoke start " + (Get-Date) + " port=" + $CdpPort)
    $head = Get-RepoHead
    $script:obs['repo_head'] = $head
    $script:obs['run_root'] = $RunRoot
    Say ("repo head: " + $head)
    Say ("run root: " + $RunRoot)

    if (-not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue)) { Fatal 'ffmpeg.exe not on PATH' }
    if (-not (Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) { Fatal 'ffprobe.exe not on PATH' }
    Say 'tools: ffmpeg and ffprobe present'
    if (-not (Test-PortFree $CdpPort)) { Fatal ("CDP port " + $CdpPort + " already in use") }

    $exe = $ExePath
    if ($exe) {
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ("supplied -ExePath not found: " + $exe) }
        $leaf = Split-Path -Leaf $exe
        if ($leaf -notmatch '^aerodirector(\.exe)?$') { Fatal ("supplied -ExePath is not aerodirector.exe: " + $leaf) }
        $script:obs['exe'] = 'supplied'
        Say ("using supplied exe: " + $exe)
    } else {
        if (-not $TargetDir) { $TargetDir = Join-Path $repo 'target-windows' }
        $exe = Join-Path $TargetDir 'debug\aerodirector.exe'
        $ui = Join-Path $repo 'apps\desktop\ui'
        $env:Path = "$env:USERPROFILE\.cargo\bin;$env:APPDATA\npm;$env:Path"
        if (-not (Test-Path (Join-Path $ui 'node_modules'))) {
            Say 'pnpm install (frozen lockfile)'
            $code = Invoke-Cmd ('cd /d ' + $ui + ' && pnpm.cmd install --frozen-lockfile') (Join-Path $RunRoot 'pnpm-install.log')
            if ($code -ne 0) { Fatal ('pnpm install failed: ' + $code) }
        }
        Say 'pnpm build (tsc typecheck + vite build)'
        $code = Invoke-Cmd ('cd /d ' + $ui + ' && pnpm.cmd build') (Join-Path $RunRoot 'pnpm-build.log')
        if ($code -ne 0) { Fatal ('pnpm build failed: ' + $code) }
        Say 'cargo build -p aerodirector --features tauri/custom-protocol --locked'
        $env:CARGO_TARGET_DIR = $TargetDir
        $code = Invoke-Cmd ('cd /d ' + $repo + ' && cargo build -p aerodirector --features tauri/custom-protocol --locked') (Join-Path $RunRoot 'cargo-build.log')
        if ($code -ne 0) { Fatal ('cargo build failed: ' + $code) }
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ('built exe missing: ' + $exe) }
        $script:obs['exe'] = 'built'
        $script:obs['target_dir'] = $TargetDir
    }
    $script:obs['exe_path'] = $exe

    $mediaA = Join-Path $runMedia 'synthetic-a.mp4'
    $mediaB = Join-Path $runMedia 'synthetic-b.mp4'
    $gen = '-hide_banner -y -f lavfi -i testsrc=size=1920x1080:rate=30000/1001 -frames:v 30 -c:v mpeg4'
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaA) (Join-Path $RunRoot 'gen-a.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed (a)' }
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaB) (Join-Path $RunRoot 'gen-b.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed (b)' }
    Say 'synthetic source media generated (30 frames, 1920x1080, 30000/1001)'
    $script:obs['synthetic_media'] = @('synthetic-a.mp4', 'synthetic-b.mp4')

    Say 'launching app with runtime-only WebView2 debug port'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ('--remote-debugging-port=' + $CdpPort)
    $script:appProc = Start-Process -FilePath $exe -PassThru
    $script:obs['app_pid'] = $script:appProc.Id
    $h = [IntPtr]::Zero
    for ($i = 0; $i -lt 40 -and $h -eq [IntPtr]::Zero; $i++) {
        Start-Sleep -Milliseconds 500
        $script:appProc.Refresh()
        $h = $script:appProc.MainWindowHandle
    }
    if ($h -eq [IntPtr]::Zero) { Fatal 'app main window never appeared' }
    $script:appHandle = $h
    Say ("app pid=" + $script:appProc.Id + " window=" + $h)
    Start-Sleep -Seconds 3
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($script:appHandle)
    [void](Assert ($script:appEl.Current.ClassName -eq 'Tauri Window') 'app window class is Tauri Window')
    [void](Assert ($script:appEl.Current.Name -match '^AeroDirector') 'app window title is AeroDirector')

    # One NameProperty query wakes the Chromium accessibility bridge.
    [void](Uia-ByName $script:appEl 'New Project')
    Start-Sleep -Seconds 2
    [void](Assert ((Uia-ByName $script:appEl 'New Project') -ne $null) 'UIA sees the webview button tree')

    $targets = $null
    for ($i = 0; $i -lt 20 -and -not $targets; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $targets = @((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json)
            $targets = @($targets | Where-Object { $_.type -eq 'page' })
        } catch { $targets = $null }
    }
    if (-not $targets) { Fatal 'WebView2 CDP page target not reachable' }
    Say ("cdp page target: " + $targets[0].url)
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $script:ws.ConnectAsync([Uri]$targets[0].webSocketDebuggerUrl, $script:tok).Wait() | Out-Null
    [void](Assert ($script:ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) 'CDP websocket open')
    [void](Eval 'true')

    # 1. Home screen.
    [void](Assert (DomWait "!!document.querySelector('.ModeChip--native')" 15) 'NATIVE mode chip present')
    [void](Assert ((Dom "document.body.innerText.includes('No project open.')") -eq $true) 'home shows no project open')

    # 2. New Project modal -> Create -> Studio.
    if (-not (Uia-Invoke $script:appEl 'New Project')) { Fatal 'cannot open New Project modal' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='New Project')" 10) 'New Project modal visible')
    if (-not (Uia-Invoke $script:appEl 'Create')) { Fatal 'cannot create project' }
    $studioOk = DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Studio')" 15
    [void](Assert $studioOk 'Studio screen after Create')
    if (-not $studioOk) { Say ("DOM after create: " + (Dom 'document.body.innerText')) }
    $st = Status-Text
    Say ("status: " + $st)
    [void](Assert ($st -match 'rev 0' -and $st -match 'unsaved changes') 'fresh project is unsaved at rev 0')

    # 3. Empty-preview guard: no timeline clips -> no preview, no video.
    $guard = Preview-Guard-Snapshot
    Say ("preview pane before clips: " + $guard)
    $script:obs['empty_preview_guard'] = $guard
    [void](Assert ($guard -match 'Empty timeline' -and $guard -match '"videos":0') 'empty-preview guard: Empty timeline shown, no video element')

    # 4. Save As through the native save dialog, then plain Save.
    if (-not (Uia-Invoke $script:appEl 'Save As')) { Fatal 'Save As button unreachable' }
    $projectJson = Join-Path $runProject 'project.json'
    if (-not (Pick-File $projectJson 'save' 'untitled.json')) { Fatal 'Save As native dialog flow failed' }
    $st = Status-Text
    [void](Assert ($st -match 'project\.json' -and $st -match 'saved' -and $st -notmatch 'unsaved changes') 'project saved to temp path via native Save dialog')
    if (-not (Uia-Invoke $script:appEl 'Save')) { Fatal 'Save button unreachable' }
    Start-Sleep -Seconds 2
    [void](Assert ((Status-Text) -match 'saved') 'Save with existing path needs no dialog')

    # 5. Close, Home, Import screen, reopen the saved project from there: the
    # Import screen is only reachable from Home, and importing needs an open
    # project, so a real user must reopen the saved project on that screen.
    if (-not (Uia-Invoke $script:appEl 'Close')) { Fatal 'Close button unreachable' }
    [void](Assert (DomWait "document.body.innerText.includes('No project open')" 10) 'project closed')
    if (-not (Uia-Invoke $script:appEl 'Home')) { Fatal 'Home button unreachable' }
    if (-not (Uia-Invoke $script:appEl 'Import Footage')) { Fatal 'Import Footage button unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 10) 'Import screen visible')
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open button unreachable' }
    if (-not (Pick-File $projectJson 'open' $null)) { Fatal 'Open native dialog flow failed' }
    Start-Sleep -Seconds 2
    [void](Assert ((Status-Text) -match 'project\.json') 'saved project reopened through native Open dialog')

    # 6. Native dialog cancellation: the dialog must close and the app must
    # stay responsive (the next step proves responsiveness by really using it).
    if (-not (Uia-Invoke $script:appEl 'Choose Files')) { Fatal 'Choose Files button unreachable' }
    [void](Assert (Pick-File '' 'cancel' '') 'import file dialog opens and native Cancel closes it')
    [void](Assert ((Dom "document.body.innerText.includes('No files currently importing.')") -eq $true) 'app responsive after dialog cancel')

    # 7. Two real imports, each one synthetic file through the native dialog.
    $imports = @(
        @{ key = 'a'; path = $mediaA },
        @{ key = 'b'; path = $mediaB }
    )
    foreach ($imp in $imports) {
        $beforeId = Import-JobId
        if (-not (Uia-Invoke $script:appEl 'Choose Files')) { Fatal ('Choose Files unreachable for synthetic-' + $imp.key) }
        if (-not (Pick-File $imp.path 'open' '')) { Fatal ('import dialog failed for synthetic-' + $imp.key) }
        $ok = Import-WaitDone $beforeId 240
        $snap = Import-Snapshot
        Say ("import observed: " + $snap + " (synthetic-" + $imp.key + ", after job id " + $beforeId + ")")
        $script:obs['import_' + $imp.key] = $snap
        if (-not $snap) { Fail ('import snapshot missing for synthetic-' + $imp.key); continue }
        [void](Assert $ok ('import job for synthetic-' + $imp.key + ' reached Done'))
    }
    [void](Assert (DomWait "document.querySelectorAll('.MediaItem').length===2" 15) 'media bin lists two imported files')
    $bin = Media-Bin-Snapshot
    Say ("media bin: " + $bin)
    $script:obs['media_bin'] = $bin
    [void](Assert ($bin -match 'synthetic-a\.mp4' -and $bin -match 'synthetic-b\.mp4') 'media bin lists both imported files')
    [void](Assert ($bin -notmatch '"thumb":false') 'media bin shows real thumbnails for every item')
    if (-not (Uia-Invoke $script:appEl 'Done')) { Fatal 'Import Done button unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Studio')" 10) 'back on Studio after import')

    # 8. Append both clips through the real Source Monitor control.
    [void](Assert ((Dom-ClickMedia 0) -eq 'clicked') 'select first media item (DOM click)')
    [void](Assert (DomWait "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.includes('synthetic-a.mp4'))})()" 10) 'Source Monitor shows first media')
    [void](Dom-PressAppendKey)
    [void](Assert (DomWait "document.querySelectorAll('.TimelineClip').length===1" 20) 'first append creates one timeline clip')
    [void](Assert ((Status-Text) -match 'rev 1') 'revision advanced to 1 after first append')
    [void](Assert ((Dom-ClickMedia 1) -eq 'clicked') 'select second media item (DOM click)')
    [void](Assert (DomWait "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.includes('synthetic-b.mp4'))})()" 10) 'Source Monitor shows second media')
    [void](Dom-PressAppendKey)
    [void](Assert (DomWait "document.querySelectorAll('.TimelineClip').length===2" 20) 'second append creates second timeline clip')
    [void](Assert ((Status-Text) -match 'rev 2') 'revision advanced to 2 after second append')
    $script:obs['timeline_clips'] = 2

    # 9. Await the real preview render and the preview video element.
    $video = DomWait "(()=>{const v=document.querySelector('video');return !!(v&&v.src&&v.readyState>=2)})()" 90
    $vsnap = Dom "(()=>{const v=document.querySelector('video');return v?JSON.stringify({src:!!v.src,ready:v.readyState,dur:v.duration}):'none'})()"
    Say ("preview video: " + $vsnap)
    $script:obs['preview_video'] = $vsnap
    [void](Assert $video 'preview job produced a playable video element')

    # 10. Export dialog: presets, destination defaults, overwrite consent.
    if (-not (Uia-Invoke $script:appEl 'Export')) { Fatal 'Export button unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Export Video')" 10) 'Export modal visible')
    $modal = Dom "(()=>{const m=document.querySelector('.Modal');if(!m)return 'nomodal';return JSON.stringify({radios:[...m.querySelectorAll('input[type=radio]')].map(r=>r.checked),overwrite:m.querySelector('input[type=checkbox]').checked,buttons:[...m.querySelectorAll('button')].map(b=>b.textContent.trim())})})()"
    Say ("export modal: " + $modal)
    $script:obs['export_modal_defaults'] = $modal
    [void](Assert ($modal -match '"radios":\[true,false\]' -and $modal -match '"overwrite":false') 'export modal defaults: 1080p checked, overwrite consent unchecked')
    [void](Assert ((Dom-ClickModalRadio 1) -eq 'clicked') 'select 4K30 preset radio')
    [void](Assert ((Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(r=>r.checked))") -match 'false,true') '4K30 preset is selected')

    $export4k = Join-Path $runExport 'export-4k30.mp4'
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal '4K30 export destination dialog failed' }
    $term = Export-WaitTerminal 300
    Say ("4K30 export terminal state: " + $term)
    $script:obs['export_4k30_state'] = $term
    [void](Assert ($term -eq 'done') '4K30 export completed from the UI')
    $facts4k = Probe-Video $export4k (Join-Path $RunRoot 'ffprobe-4k30.json')
    Say ("4K30 file facts: " + ($facts4k | ConvertTo-Json -Compress))
    $script:obs['export_4k30_facts'] = $facts4k
    [void](Assert ($facts4k -and $facts4k.width -eq 3840 -and $facts4k.height -eq 2160 -and $facts4k.frames -gt 0) '4K30 export is 3840x2160 with frames')

    # 11. Overwrite consent: same destination without consent must be refused.
    if ((Dom-ClickModalButton 'Close') -ne 'clicked') { Fatal 'cannot close export modal (done state)' }
    if (-not (Uia-Invoke $script:appEl 'Export')) { Fatal 'Export button unreachable (refusal round)' }
    [void](Assert ((Dom-ClickModalRadio 1) -eq 'clicked') 'select 4K30 preset radio (refusal round)')
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable (refusal round)' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal 'refusal round destination dialog failed' }
    $term = Export-WaitTerminal 120
    Say ("refusal terminal state: " + $term)
    $script:obs['export_refusal_state'] = $term
    [void](Assert ($term -eq 'refused') 'export to existing destination without consent fails with output_exists')

    # 12. Consent given through the real checkbox -> overwrite succeeds.
    if ((Dom-ClickModalButton 'Close') -ne 'clicked') { Fatal 'cannot close export modal (refused state)' }
    if (-not (Uia-Invoke $script:appEl 'Export')) { Fatal 'Export button unreachable (consent round)' }
    [void](Assert ((Dom-ClickModalRadio 1) -eq 'clicked') 'select 4K30 preset radio (consent round)')
    [void](Assert ((Dom-ClickModalCheckbox) -eq 'clicked') 'check the explicit overwrite-consent checkbox')
    [void](Assert ((Dom "document.querySelector('.Modal input[type=checkbox]').checked") -eq $true) 'overwrite consent checkbox is checked')
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable (consent round)' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal 'consent round destination dialog failed' }
    $term = Export-WaitTerminal 300
    Say ("consented overwrite terminal state: " + $term)
    $script:obs['export_consent_state'] = $term
    [void](Assert ($term -eq 'done') 'consented overwrite export completes')

    # 13. 1080p preset: fresh destination, dialog default follows the preset.
    if ((Dom-ClickModalButton 'Close') -ne 'clicked') { Fatal 'cannot close export modal (consent done)' }
    if (-not (Uia-Invoke $script:appEl 'Export')) { Fatal 'Export button unreachable (1080p round)' }
    $r = Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(x=>x.checked))"
    [void](Assert ($r -match 'true,false') 'fresh export modal defaults to 1080p')
    $export1080 = Join-Path $runExport 'export-1080p.mp4'
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable (1080p round)' }
    if (-not (Pick-File $export1080 'save' 'export-1080p.mp4')) { Fatal '1080p destination dialog failed' }
    $term = Export-WaitTerminal 300
    Say ("1080p export terminal state: " + $term)
    $script:obs['export_1080p_state'] = $term
    [void](Assert ($term -eq 'done') '1080p export completed from the UI')
    $facts1080 = Probe-Video $export1080 (Join-Path $RunRoot 'ffprobe-1080p.json')
    Say ("1080p file facts: " + ($facts1080 | ConvertTo-Json -Compress))
    $script:obs['export_1080p_facts'] = $facts1080
    [void](Assert ($facts1080 -and $facts1080.width -eq 1920 -and $facts1080.height -eq 1080 -and $facts1080.frames -gt 0) '1080p export is 1920x1080 with frames')
    if ((Dom-ClickModalButton 'Close') -ne 'clicked') { Fatal 'cannot close export modal (1080p done)' }

    # 14. Persist the edited timeline, then reopen and verify restoration.
    if (-not (Uia-Invoke $script:appEl 'Save')) { Fatal 'Save button unreachable (persist)' }
    Start-Sleep -Seconds 2
    [void](Assert ((Status-Text) -match 'saved') 'edited timeline saved to the project file')
    if (-not (Uia-Invoke $script:appEl 'Close')) { Fatal 'Close button unreachable (final)' }
    [void](Assert (DomWait "document.body.innerText.includes('No project open')" 10) 'project closed before final reopen')
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open button unreachable (final reopen)' }
    if (-not (Pick-File $projectJson 'open' '')) { Fatal 'final reopen dialog failed' }
    [void](Assert (DomWait "document.querySelectorAll('.TimelineClip').length===2" 20) 'reopened project restores both timeline clips')
    $st = Status-Text
    Say ("reopened status: " + $st)
    [void](Assert ($st -match 'project\.json' -and $st -match 'rev 0') 'reopened project resets to rev 0')
    [void](Assert (DomWait "document.querySelectorAll('.MediaItem').length===2" 15) 'reopened project restores media items')
    $bin = Media-Bin-Snapshot
    $script:obs['reopened_media'] = $bin
    [void](Assert ($bin -match 'synthetic-a\.mp4' -and $bin -match 'synthetic-b\.mp4' -and $bin -notmatch '"thumb":false') 'reopened project restores media and thumbnails')
    $reopenPreview = Preview-Guard-Snapshot
    Say ("reopened preview pane: " + $reopenPreview)
    $script:obs['reopened_preview'] = $reopenPreview
    [void](Assert ($reopenPreview -match '"videos":0') 'revision-0 preview suppression holds after reopen (no stale video)')

    Say 'UI flow complete'
}

foreach ($d in @($RunRoot, $runMedia, $runExport, $runProject)) {
    New-Item -ItemType Directory -Force -Path $d | Out-Null
}
try {
    Main-Flow
} catch {
    $script:hadError = $true
    Say ("ERROR: " + $_)
} finally {
    Cleanup
}
$script:obs['failures'] = $script:failures
$script:obs['had_error'] = $script:hadError
$script:obs['finished'] = (Get-Date).ToString('s')
$exitCode = 0
if ($script:failures -gt 0 -or $script:hadError) { $exitCode = 1 }
$script:obs['exit_code'] = $exitCode
$script:obs | ConvertTo-Json -Depth 5 | Out-File -LiteralPath $script:summaryPath -Encoding UTF8
Say ("summary: " + $script:summaryPath)
Say ("RESULT: failures=" + $script:failures + " hadError=" + $script:hadError + " exit=" + $exitCode)
exit $exitCode
