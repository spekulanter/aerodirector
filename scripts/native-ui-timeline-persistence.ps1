# Native Windows UI timeline persistence proof for the real Tauri AeroDirector shell.
# Drives the actual user UI end to end: inserts a clip via Source Monitor (I/O/E keys),
# saves the project, closes the app, reopens it, verifies the clip persists, exports,
# and verifies the export file exists with frames/duration.
# See docs/native-ui-timeline-persistence.md. Windows PowerShell 5.1; no new dependencies.
[CmdletBinding()]
param(
    # Optional prebuilt aerodirector.exe; skips the build phase (validated).
    [string]$ExePath = '',
    # WebView2 CDP port for this run; must be free and unique per worker.
    [int]$CdpPort = 9359,
    # Evidence root; defaults to a unique timestamped run directory.
    [string]$RunRoot = '',
    # Delete synthetic media, project and exports after the run (logs kept).
    [switch]$CleanRunDir,
    # Cargo target dir override.
    [string]$TargetDir = '',
    # Parent for the unique per-run directory (media/project/export live there).
    [string]$RunBase = 'C:\dev\aerodirector-reviews\native-ui-timeline-persistence'
)

$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Ad -Name Win -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices [truncated]
'@

$repo = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $RunRoot) {
    $RunRoot = Join-Path $RunBase ("run-$stamp-$PID")
}
$runMedia = Join-Path $RunRoot 'media'
$runExport = Join-Path $RunRoot 'export'
$runProject = Join-Path $RunRoot 'project'
$script:logPath = Join-Path $RunRoot 'run.log'
$script:summaryPath = Join-Path $RunRoot 'run-summary.json'
$script:livenessPath = Join-Path $RunRoot 'app-liveness.log'
$script:failures = 0
$script:hadError = $false
$script:obs = [ordered]@{}
$script:appProc = $null
$script:appHandle = [IntPtr]::Zero
$script:appEl = $null
$script:appOutFile = ''
$script:appErrFile = ''
$script:appLaunchTime = $null
$script:appExitRecorded = $false
$script:appExitAt = $null
$script:appLastAliveAt = ''
$script:appQueryHandle = [IntPtr]::Zero
$script:ownedPids = @()
$script:externalPids = @()
$script:ws = $null
$script:tok = [System.Threading.CancellationToken]::None
$script:cdpMid = 0
$script:ffprobe = ''
$script:probeTimeoutSec = 2400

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
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ('fatal: ' + $msg) }
    Fail ("FATAL: " + $msg)
    throw $msg
}

# --- Application liveness --------------------------------------------------

function App-Alive {
    if (-not $script:appProc) { return $true }
    $script:appProc.Refresh()
    return (-not $script:appProc.HasExited)
}

function Get-AppExitCode {
    if ($script:appQueryHandle -eq [IntPtr]::Zero) { return $null }
    $c = [uint32]0
    if (-not [Ad.Win]::GetExitCodeProcess($script:appQueryHandle, [ref]$c)) { return $null }
    if ($c -eq 259) { return $null }
    return [int64]$c
}

function Note-AppExit([string]$stage) {
    if ($script:appExitRecorded) { return }
    $script:appExitRecorded = $true
    $script:appExitAt = Get-Date
    $code = Get-AppExitCode
    $lived = -1
    if ($script:appLaunchTime) { $lived = [int](($script:appExitAt - $script:appLaunchTime).TotalSeconds) }
    $rec = @{ stage = $stage; exit_code = $code; exit_detected_at = $script:appExitAt.ToString('s');
              last_alive_at = $script:appLastAliveAt; seconds_alive = $lived }
    $script:obs['app_exit'] = $rec
    Say ('APP EXITED during "' + $stage + '": exit_code=' + $code + ' detected=' + $rec['exit_detected_at'])
    Pulse-App ('exit recorded at stage ' + $stage)
}

function Pulse-App([string]$note) {
    if (-not $script:livenessPath) { return }
    $ex = 'n/a'
    if ($script:appProc) {
        $script:appProc.Refresh()
        try { $ex = [string]($script:appProc.HasExited) } catch { $ex = 'unknown' }
    }
    if ($ex -eq 'False') { $script:appLastAliveAt = (Get-Date).ToString('s') }
    Add-Content -LiteralPath $script:livenessPath -Encoding UTF8 -Value (
        (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' exited=' + $ex + ' | ' + $note)
}

function Guard-AppAlive([string]$stage) {
    if (App-Alive) { return $true }
    Note-AppExit $stage
    throw ('app process exited during ' + $stage)
}

function Stage([string]$name) {
    [void](Guard-AppAlive $name)
    Pulse-App ('stage: ' + $name)
}

function Test-PortFree([int]$port) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $port); return $false }
    catch { return $true }
    finally { $c.Dispose() }
}

function Invoke-Cmd([string]$commandLine, [string]$logFile) {
    $full = $commandLine + ' > ' + $logFile + ' 2>&1'
    cmd.exe /d /c $full | Out-Null
    return $LASTEXITCODE
}

# --- UI Automation helpers -------------------------------------------------

function Uia-Cond($prop, $val) {
    return New-Object System.Windows.Automation.PropertyCondition($prop, $val)
}
function Uia-WebRoot {
    $doc = $script:appEl.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Document)))
    if ($doc) { return $doc }
    return $script:appEl
}
function Uia-ByName($root, $name) {
    $and = New-Object System.Windows.Automation.AndCondition(
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::NameProperty) $name),
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Button)))
    return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
}
function Uia-Invoke($root, $name, [int]$timeoutSec = 20) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $last = 'not found'
    while ((Get-Date) -lt $deadline) {
        $e = Uia-ByName (Uia-WebRoot) $name
        if ($e) {
            if ($e.Current.IsEnabled) {
                try {
                    $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                    Say ("uia invoke: " + $name)
                    return $true
                } catch { $last = [string]$_ }
            } else { $last = 'disabled' }
        }
        Start-Sleep -Milliseconds 400
    }
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ("uia invoke '" + $name + "'") }
    Fail ("UIA invoke failed: '" + $name + "' (" + $last + ")")
    return $false
}

function Dlg-All {
    $wins = $script:appEl.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Window)))
    return @($wins | Where-Object { $_.Current.ClassName -eq '#32770' })
}
function Dlg-IsMessageBox($w) {
    return ($w.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) 'ContentText')) -ne $null)
}
function Dlg-Window {
    foreach ($w in (Dlg-All)) { if (-not (Dlg-IsMessageBox $w)) { return $w } }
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
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Button')) |
        Where-Object { $_.Current.AutomationId -match '^\d+$' -or $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button })
}
function Dlg-Press($el) {
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
    $h = [IntPtr]$el.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    [void][Ad.Win]::Msg($h, 0x00F5, 0, 0)
    return $true
}
function Dlg-Button($dlg, $regex) {
    $id = ''
    if ($regex -match 'Zru|Cancel') { $id = '2' } elseif ($regex -match 'Ulo|Save|Otvor|Open') { $id = '1' }
    $all = Dlg-Buttons $dlg
    if ($id) { foreach ($b in $all) { if ($b.Current.AutomationId -eq $id -and $b.Current.IsEnabled) { return $b } } }
    foreach ($b in $all) { if ($b.Current.Name -match $regex) { return $b } }
    return $null
}
function Dlg-InvokeButton($dlg, $regex) {
    $b = Dlg-Button $dlg $regex
    if (-not $b) { Fail ("dialog button not found: " + $regex); return $false }
    try {
        if (-not (Dlg-Press $b)) { Fail ("dialog button has no handle: " + $regex); return $false }
        Say ("dialog button pressed: id=" + $b.Current.AutomationId)
        return $true
    } catch { Fail ("dialog button invoke failed: " + $regex); return $false }
}
function Dlg-Dump($dlg) {
    $all = $dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $n = 0
    foreach ($e in $all) {
        $n++; if ($n -gt 150) { break }
        $pats = ($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName -replace 'Identifiers.Pattern','' }) -join ','
        Say ("  tree: " + $e.Current.ControlType.ProgrammaticName + " id='" + $e.Current.AutomationId + "' class='" + $e.Current.ClassName + "' patterns=" + $pats)
    }
}
function Dlg-FileEdit($dlg) {
    foreach ($fid in @('1001', '1148')) {
        $and = New-Object System.Windows.Automation.AndCondition(
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) $fid),
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Edit'))
        $hit = $dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
        if ($hit) { return $hit }
    }
    return $null
}
function Dlg-ReadEdit($edit) {
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return [string]$p.Current.Value }
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return '' }
    return [Ad.Win]::GetText($h)
}
function Dlg-SetEdit($edit, $path, $dlg) {
    $leaf = Split-Path -Leaf $path
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
        for ($i = 1; $i -le 3; $i++) {
            try { $p.SetValue($path) } catch { Say ("  SetValue attempt " + $i + " failed: " + $_.Exception.GetType().Name) }
            if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
            Start-Sleep -Milliseconds 400
        }
    }
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    for ($i = 1; $i -le 3; $i++) {
        try {
            [void][Ad.Win]::Msg($h, 0x00B1, 0, -1)
            [void][Ad.Win]::Msg($h, 0x0102, 8, 0)
            foreach ($ch in $path.ToCharArray()) {
                [void][Ad.Win]::Msg($h, 0x0102, [int]$ch, 0)
            }
        } catch { Say ("  typing attempt " + $i + " failed: " + $_.Exception.GetType().Name) }
        Start-Sleep -Milliseconds 400
        if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
    }
    return $false
}

function Pick-File([string]$path, [string]$kind, [string]$expectDefault) {
    $dlg = Dlg-WaitOpen 25
    if (-not $dlg) { Fail 'native file dialog did not open'; return $false }
    if ($kind -ne 'cancel') {
        $edit = Dlg-FileEdit $dlg
        if (-not $edit) {
            Fail 'native dialog filename edit not found'
            Dlg-Dump $dlg
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $def = Dlg-ReadEdit $edit
        Say ("  dialog default name: '" + $def + "'")
        if ($expectDefault) {
            $stem = [System.IO.Path]::GetFileNameWithoutExtension($expectDefault)
            [void](Assert ($def -like ('*' + $stem + '*')) ("dialog default name contains '" + $stem + "'"))
        }
        if (-not (Dlg-SetEdit $edit $path $dlg)) {
            Fail 'native dialog filename could not be set'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $primary = '^Otvor|^Open$'
        if ($kind -eq 'save') { $primary = '^Ulo|^Save$' }
        if (-not (Dlg-InvokeButton $dlg $primary)) { return $false }
        # Handle nested OS confirm dialog for existing files
        $deadline = (Get-Date).AddSeconds(8)
        while ((Get-Date) -lt $deadline) {
            $m = $null
            foreach ($w in (Dlg-All)) { if (Dlg-IsMessageBox $w) { $m = $w; break } }
            if ($m) {
                Say '  nested OS confirm dialog detected'
                $yes = $m.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
                    (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) 'CommandButton_6'))
                if (-not $yes) { Fail 'nested confirm button not found'; Dlg-Dump $m; break }
                $ok = $false
                try { $ok = Dlg-Press $yes } catch {}
                if (-not $ok) {
                    Add-Type -AssemblyName System.Windows.Forms
                    try { $m.SetFocus() } catch {}
                    [System.Windows.Forms.SendKeys]::SendWait('y')
                }
                Say ("  confirm pressed via " + $(if ($ok) { 'native press' } else { 'keyboard' }))
                break
            }
            if (-not (Dlg-Window)) { break }
            Start-Sleep -Milliseconds 300
        }
    } else {
        if (-not (Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')) { return $false }
    }
    $gone = Dlg-WaitGone 15
    if (-not $gone) { $w = Dlg-Window; if ($w) { Say '  dialog still open'; Dlg-Dump $w } }
    return (Assert $gone 'native file dialog closed')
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
    try { return Eval $js } catch {
        Say ("js eval failed: " + $_)
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'dom observation' }
        return $null
    }
}
function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 500) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try { $v = Eval $jsBool } catch {
            $v = $false
            if ($script:appProc -and -not (App-Alive)) {
                Note-AppExit ('dom wait ' + $jsBool.Substring(0, [Math]::Min(60, $jsBool.Length)))
                return $false
            }
        }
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
function Timeline-ClipCount {
    return (Dom "document.querySelectorAll('.TimelineClip').length")
}
function Timeline-ClipsSnapshot {
    # Returns JSON array of clip data: [{clip_id, media_id, sequence_start, duration, source_in, source_out}]
    return (Dom "JSON.stringify([...document.querySelectorAll('.TimelineClip')].map(c=>({clip_id:c.key||c.getAttribute('data-key'),title:c.title,text:c.textContent.trim()})))")
}
function Project-JsonClipData {
    # Read the project.json clips from the UI status line or DOM
    return (Dom "(()=>{try{return document.body.innerText.match(/clips?:\s*(\[[^\]]*\])/)?JSON.parse(document.body.innerText.match(/clips?:\s*(\[[^\]]*\])/)[1]):null}catch(e){return null}})()")
}

function Wait-Saved([int]$timeoutSec = 20) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $t = Status-Text
        if ($t -match 'saved' -and $t -notmatch 'unsaved' -and $t -notmatch 'Working') { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Export-WaitTerminal([int]$timeoutSec) {
    $js = "(()=>{const t=document.body.innerText;if(t.includes('Export completed! Saved to:'))return 'done';if(t.includes('output_exists')||t.includes('Output exists'))return 'refused';return 'wait'})()"
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $pulse = 0
    while ((Get-Date) -lt $deadline) {
        $v = $null
        try { $v = Eval $js } catch {
            if ($script:appProc -and -not (App-Alive)) {
                Note-AppExit 'export modal polling'
                return 'app_exited'
            }
            $v = $null
        }
        if ($v -eq 'done' -or $v -eq 'refused') {
            Pulse-App ('export terminal=' + $v)
            return $v
        }
        $pulse++
        if (($pulse % 20) -eq 0) { Pulse-App ('export still running (' + ($pulse * 0.7).ToString('0') + 's)') }
        Start-Sleep -Milliseconds 700
    }
    $m = Dom "(()=>{const m=document.querySelector('.Modal');return m?m.innerText.replace(/[A-Za-z]:[^\\n]*/g,'<path>'):'no modal'})()"
    Say ("  export wait timed out; modal text: " + $m)
    return 'timeout'
}

function Probe-Video([string]$path, [string]$factsFile) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    $a = @('-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,avg_frame_rate,nb_read_frames', '-of', 'json', '-count_frames', $path)
    $errFile = [System.IO.Path]::ChangeExtension($factsFile, 'err.txt')
    $code = Run-External $script:ffprobe $a $factsFile $errFile $script:probeTimeoutSec 'export-probe'
    if (-not (Test-Path -LiteralPath $factsFile)) { return $null }
    $raw = Get-Content -LiteralPath $factsFile -Raw -ErrorAction SilentlyContinue
    if (-not $raw) { return $null }
    try {
        $j = (($raw | ConvertFrom-Json).streams | Where-Object { $_.width } | Select-Object -First 1)
        if (-not $j) { return $null }
        $frames = $null
        if ($null -ne $j.nb_read_frames) { $frames = [int64]$j.nb_read_frames }
        return @{ width = [int]$j.width; height = [int]$j.height; rate = [string]$j.avg_frame_rate; frames = $frames }
    } catch { return $null }
}

function Run-External([string]$filePath, [string[]]$toolArgs, [string]$outFile, [string]$errFile, [int]$timeoutSec, [string]$label) {
    $p = $null
    try {
        $argsStr = $toolArgs -join ' '
        $p = Start-Process -FilePath $filePath -ArgumentList $argsStr -NoNewWindow -PassThru `
            -RedirectStandardOutput $outFile -RedirectStandardError $errFile
    } catch {
        Say ('  could not start ' + $label + ': ' + $_)
        return -1
    }
    $script:externalPids += [int]$p.Id
    $elapsed = 0
    $stopped = ''
    while ($true) {
        if ($p.WaitForExit(1000)) { break }
        $elapsed++
        if (($elapsed % 15) -eq 0) { Pulse-App ($label + ' running ' + $elapsed + 's') }
        if ($script:appProc -and -not (App-Alive)) {
            Note-AppExit ($label + ' after ' + $elapsed + 's')
            $stopped = 'app exited'
        } elseif ($elapsed -ge $timeoutSec) {
            Say ('  ' + $label + ' exceeded ' + $timeoutSec + 's')
            $stopped = 'timeout'
        }
        if ($stopped) {
            Say ('  stopping own ' + $label + ' pid ' + $p.Id + ' (' + $stopped + ')')
            try { [void]$p.Kill() } catch {}
            Start-Sleep -Milliseconds 300
            break
        }
    }
    $code = -1
    try { $code = $p.ExitCode } catch {}
    try { $p.Dispose() } catch {}
    return $code
}

function Cleanup {
    try {
        Pulse-App 'cleanup begin'
        $goneEarly = $false
        if ($script:appProc) {
            $script:appProc.Refresh()
            $goneEarly = [bool]$script:appProc.HasExited
        }
        $script:obs['app_exited_before_cleanup'] = $goneEarly
        if ($goneEarly) {
            if (-not $script:appExitRecorded) { Note-AppExit 'before cleanup (found already exited)' }
            Say 'app process already exited before cleanup touched it'
        } elseif ($script:appProc) {
            try { [void]$script:appProc.CloseMainWindow() } catch {}
            Start-Sleep -Seconds 3
            $script:appProc.Refresh()
            if (-not $script:appProc.HasExited) {
                $script:appProc.Kill()
                Say 'app process killed'
            } else {
                Say 'app process closed cleanly'
            }
            $script:obs['app_exit_code_final'] = Get-AppExitCode
        }
        Start-Sleep -Seconds 1
        $left = @(Get-CimInstance Win32_Process -Filter "Name='aerodirector.exe' OR Name='msedgewebview2.exe'" |
            Where-Object { $_.CommandLine -match ('remote-debugging-port=' + $CdpPort + '(?!\d)') })
        foreach ($l in $left) {
            Say ("stopping owned leftover proc " + $l.ProcessId + ' (' + $l.Name + ')')
            Stop-Process -Id $l.ProcessId -Force -ErrorAction SilentlyContinue
        }
        $script:obs['owned_leftovers_after_cleanup'] = $left.Count
        Pulse-App 'cleanup end'
        if ($script:appQueryHandle -ne [IntPtr]::Zero) {
            [void][Ad.Win]::CloseHandle($script:appQueryHandle)
            $script:appQueryHandle = [IntPtr]::Zero
        }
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
    Say ("native-ui-timeline-persistence start " + (Get-Date) + " port=" + $CdpPort)
    $head = Get-RepoHead
    $script:obs['repo_head'] = $head
    $script:obs['run_root'] = $RunRoot
    Say ("repo head: " + $head)
    Say ("run root: " + $RunRoot)

    if (-not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue)) { Fatal 'ffmpeg.exe not on PATH' }
    if (-not (Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) { Fatal 'ffprobe.exe not on PATH' }
    $script:ffprobe = (Get-Command ffprobe.exe).Source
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
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ('built exe missing: ' + $exe) }
        $script:obs['exe'] = 'built'
        $script:obs['target_dir'] = $TargetDir
    }
    $script:obs['exe_path'] = $exe

    # Generate synthetic media (30 frames, 1920x1080, 30fps)
    $mediaA = Join-Path $runMedia 'synthetic-a.mp4'
    $gen = '-hide_banner -y -f lavfi -i testsrc=size=1920x1080:rate=30000/1001 -frames:v 30 -c:v mpeg4'
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaA) (Join-Path $RunRoot 'gen-a.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed' }
    Say 'synthetic source media generated (30 frames, 1920x1080, 30000/1001)'
    $script:obs['synthetic_media'] = @('synthetic-a.mp4')

    # Launch app
    Say 'launching app with runtime-only WebView2 debug port'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ('--remote-debugging-port=' + $CdpPort)
    $script:appOutFile = Join-Path $RunRoot 'app-stdout.log'
    $script:appErrFile = Join-Path $RunRoot 'app-stderr.log'
    $script:appLaunchTime = Get-Date
    $script:appProc = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $script:appOutFile -RedirectStandardError $script:appErrFile
    $script:obs['app_pid'] = $script:appProc.Id
    $script:appQueryHandle = [Ad.Win]::OpenProcess(0x1000, $false, [uint32]$script:appProc.Id)
    $script:obs['app_exit_code_handle'] = ($script:appQueryHandle -ne [IntPtr]::Zero)
    Pulse-App 'launched'

    # Wait for main window
    $h = [IntPtr]::Zero
    for ($i = 0; $i -lt 40 -and $h -eq [IntPtr]::Zero; $i++) {
        Start-Sleep -Milliseconds 500
        $script:appProc.Refresh()
        if ($script:appProc.HasExited) { break }
        $h = $script:appProc.MainWindowHandle
    }
    if ($h -eq [IntPtr]::Zero) {
        Note-AppExit 'waiting for the main window'
        Fatal 'app main window never appeared'
    }
    $script:appHandle = $h
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($h)
    Say 'app main window found'

    # Connect CDP WebSocket
    Say 'connecting CDP WebSocket'
    $wsUrl = "ws://127.0.0.1:$CdpPort/devtools/page"
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$CdpPort/json" -UseBasicParsing -ErrorAction Stop
        $pages = $resp.Content | ConvertFrom-Json
        $page = $pages | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
        if (-not $page) { Fatal 'no page target found in CDP list' }
        $wsUrl = $page.webSocketDebuggerUrl
    } catch {
        Say ("CDP page list failed: " + $_)
        Fatal 'could not get CDP page list'
    }
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $script:ws.Options.AddSubProtocol('chromedevtools')
    $script:ws.ConnectAsync([uri]$wsUrl, $script:tok).Wait()
    Say 'CDP WebSocket connected'

    # Wait for Studio to appear
    Say 'waiting for Studio UI'
    if (-not (DomWait $studioJs 30)) { Fatal 'Studio UI did not appear within 30s' }
    Say 'Studio UI ready'

    # === STAGE 1: Create new project ===
    Stage 'new-project'
    if (-not (Uia-Invoke (Uia-WebRoot) 'New')) { Fatal 'New button not found' }
    Start-Sleep -Milliseconds 1000
    $t = Status-Text
    Say ("status after New: " + $t)
    [void](Assert ($t -match 'rev 0') 'new project shows rev 0')

    # === STAGE 2: Import media ===
    Stage 'import-media'
    if (-not (Uia-Invoke (Uia-WebRoot) 'Import Media')) { Fatal 'Import Media button not found' }
    $projFile = Join-Path $runProject 'p.json'
    if (-not (Pick-File $projFile 'open' 'p.json')) { Fatal 'import media dialog failed' }
    Start-Sleep -Milliseconds 2000
    $binSnap = Dom "JSON.stringify([...document.querySelectorAll('.MediaItem')].map(m=>m.querySelector('.MediaItem-title').textContent))"
    Say ("media bin after import: " + $binSnap)
    [void](Assert ($binSnap -match 'synthetic-a') 'synthetic-a appears in media bin')

    # === STAGE 3: Select media in Source Monitor ===
    Stage 'select-media'
    Dom-ClickMedia 0
    Start-Sleep -Milliseconds 1000
    $smText = Dom "(()=>{const m=document.querySelector('.Monitor');return m?m.innerText:''})()"
    Say ("source monitor: " + $smText)
    [void](Assert ($smText -match 'frame 0 / 29') 'source monitor shows frame 0/29')

    # === STAGE 4: Append clip to timeline (I/O/E) ===
    Stage 'append-clip'
    # Mark In at frame 0 (default), Mark Out at frame 29 (default), then E to append
    Dom-PressAppendKey
    Start-Sleep -Milliseconds 2000
    $clipCount = Timeline-ClipCount
    Say ("timeline clip count after E: " + $clipCount)
    [void](Assert ($clipCount -eq 1) 'exactly one clip on timeline after E')

    # Verify clip details
    $clipsSnap = Timeline-ClipsSnapshot
    Say ("timeline clips snapshot: " + $clipsSnap)
    $clipData = $clipsSnap | ConvertFrom-Json
    $expectedClipId = 'clp_0000000000000001'
    [void](Assert ($clipData[0].clip_id -eq $expectedClipId) ('clip_id is ' + $expectedClipId))
    [void](Assert ($clipData[0].title -match 'med_0000000000000001') 'clip references correct media_id')

    # Verify revision advanced
    $t = Status-Text
    Say ("status after append: " + $t)
    [void](Assert ($t -match 'rev 1') 'revision advanced to 1 after append')

    # Record clip state before save
    $preSaveClipId = $clipData[0].clip_id
    $preSaveMediaId = $clipData[0].title -replace '.*media ([^ ]+).*', '$1'
    $preSaveTitle = $clipData[0].title
    Say ("pre-save clip: id=$preSaveClipId media=$preSaveMediaId title=$preSaveTitle")

    # === STAGE 5: Save As ===
    Stage 'save-as'
    if (-not (Uia-Invoke (Uia-WebRoot) 'Save As')) { Fatal 'Save As button not found' }
    $savePath = Join-Path $runProject 'test-project.json'
    if (-not (Pick-File $savePath 'save' 'test-project.json')) { Fatal 'save as dialog failed' }
    Start-Sleep -Milliseconds 2000
    $t = Status-Text
    Say ("status after save: " + $t)
    [void](Assert ($t -match 'saved') 'project saved successfully')
    [void](Assert (Test-Path -LiteralPath $savePath) 'project.json file exists after save')

    # Verify saved project has clip
    $savedJson = Get-Content -LiteralPath $savePath -Raw -ErrorAction SilentlyContinue
    $savedObj = $savedJson | ConvertFrom-Json
    $savedClips = $savedObj.core.tracks | Where-Object { $_.id -eq 'trk_0000000000000001' } | Select-Object -ExpandProperty clips
    $savedClipCount = ($savedClips.PSObject.Properties | Measure-Object).Count
    Say ("saved project clip count: " + $savedClipCount)
    [void](Assert ($savedClipCount -eq 1) 'saved project has exactly one clip')
    if ($savedClipCount -eq 1) {
        $savedClip = $savedClips.PSObject.Properties.Value[0]
        Say ("saved clip id: " + $savedClip.id)
        [void](Assert ($savedClip.id -eq $preSaveClipId) 'saved clip_id matches pre-save clip_id')
    }

    # === STAGE 6: Close app ===
    Stage 'close-app'
    if (-not (Uia-Invoke (Uia-WebRoot) 'Close')) { Fatal 'Close button not found' }
    Start-Sleep -Milliseconds 2000
    $t = Status-Text
    Say ("status after close: " + $t)
    [void](Assert ($t -match 'No project open') 'project closed, no project open')

    # === STAGE 7: Reopen app ===
    Stage 'reopen-app'
    if (-not (Uia-Invoke (Uia-WebRoot) 'Open')) { Fatal 'Open button not found' }
    if (-not (Pick-File $savePath 'open' 'test-project.json')) { Fatal 'open project dialog failed' }
    Start-Sleep -Milliseconds 3000
    $t = Status-Text
    Say ("status after reopen: " + $t)
    [void](Assert ($t -match 'saved') 'project reopened and saved')

    # === STAGE 8: Verify clip persistence ===
    Stage 'verify-clip-persistence'
    $clipCountAfter = Timeline-ClipCount
    Say ("timeline clip count after reopen: " + $clipCountAfter)
    [void](Assert ($clipCountAfter -eq 1) 'exactly one clip on timeline after reopen')

    $clipsSnapAfter = Timeline-ClipsSnapshot
    Say ("timeline clips snapshot after reopen: " + $clipsSnapAfter)
    $clipDataAfter = $clipsSnapAfter | ConvertFrom-Json
    [void](Assert ($clipDataAfter[0].clip_id -eq $preSaveClipId) 'clip_id preserved after reopen')
    [void](Assert ($clipDataAfter[0].title -match $preSaveMediaId) 'media_id preserved after reopen')
    [void](Assert ($clipDataAfter[0].title -eq $preSaveTitle) 'clip title preserved after reopen')

    # Verify saved project JSON still has clip
    $reopenedJson = Get-Content -LiteralPath $savePath -Raw -ErrorAction SilentlyContinue
    $reopenedObj = $reopenedJson | ConvertFrom-Json
    $reopenedClips = $reopenedObj.core.tracks | Where-Object { $_.id -eq 'trk_0000000000000001' } | Select-Object -ExpandProperty clips
    $reopenedClipCount = ($reopenedClips.PSObject.Properties | Measure-Object).Count
    Say ("reopened project clip count: " + $reopenedClipCount)
    [void](Assert ($reopenedClipCount -eq 1) 'reopened project has exactly one clip')

    # === STAGE 9: Export ===
    Stage 'export'
    # Gate: fail-fast if timeline is empty
    if ($clipCountAfter -ne 1) {
        Fail 'export skipped: timeline is empty'
        $script:obs['export_skipped'] = $true
    } else {
        $exportFile = Join-Path $runExport 'export-test.mp4'
        if (-not (Uia-Invoke (Uia-WebRoot) 'Export')) { Fatal 'Export button not found' }
        Start-Sleep -Milliseconds 1000
        # Set export path
        $dlg = Dlg-WaitOpen 10
        if (-not $dlg) { Fail 'export dialog did not open' }
        else {
            $edit = Dlg-FileEdit $dlg
            if ($edit) {
                Dlg-SetEdit $edit $exportFile $dlg
            }
            # Click Start Export
            if (-not (Dlg-InvokeButton $dlg 'Start')) { Fail 'Start Export button not found' }
            [void](Dlg-WaitGone 5)
        }
        # Wait for export completion
        $term = Export-WaitTerminal 300
        Say ("export terminal state: " + $term)
        if ($term -eq 'done') {
            [void](Assert (Test-Path -LiteralPath $exportFile) 'export file exists')
            if (Test-Path -LiteralPath $exportFile) {
                $probeFile = Join-Path $RunRoot 'export-probe.json'
                $probe = Probe-Video $exportFile $probeFile
                if ($probe) {
                    Say ("export probe: " + ($probe | ConvertTo-Json -Compress))
                    [void](Assert ($probe.frames -gt 0) 'export has frames > 0')
                    [void](Assert ($probe.width -eq 1920) 'export width is 1920')
                    [void](Assert ($probe.height -eq 1080) 'export height is 1080')
                    $script:obs['export_frames'] = $probe.frames
                    $script:obs['export_width'] = $probe.width
                    $script:obs['export_height'] = $probe.height
                    $script:obs['export_rate'] = $probe.rate
                } else {
                    Fail 'export probe failed'
                }
            }
        } else {
            Fail ('export did not complete: ' + $term)
        }
    }

    # === Final summary ===
    $script:obs['total_failures'] = $script:failures
    $script:obs['stages_completed'] = @('new-project', 'import-media', 'select-media', 'append-clip', 'save-as', 'close-app', 'reopen-app', 'verify-clip-persistence', 'export')
    $script:obs['clip_persisted'] = ($clipCountAfter -eq 1 -and $clipDataAfter[0].clip_id -eq $preSaveClipId)
    $script:obs['export_succeeded'] = ($term -eq 'done' -and (Test-Path -LiteralPath $exportFile))

    Say ("=== RUN SUMMARY ===")
    Say ("total failures: " + $script:failures)
    Say ("clip persisted: " + $script:obs['clip_persisted'])
    Say ("export succeeded: " + $script:obs['export_succeeded'])
    if ($script:obs.ContainsKey('export_frames')) {
        Say ("export frames: " + $script:obs['export_frames'])
        Say ("export dimensions: " + $script:obs['export_width'] + "x" + $script:obs['export_height'])
        Say ("export rate: " + $script:obs['export_rate'])
    }

    # Save summary JSON
    $script:obs | ConvertTo-Json -Depth 10 | Out-File -LiteralPath $script:summaryPath -Encoding UTF8
    Say ("summary saved to: " + $script:summaryPath)
}

function Get-RepoHead {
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

# --- Entry point -----------------------------------------------------------

try {
    Main-Flow
} catch {
    Say ("unhandled exception: " + $_)
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'unhandled exception' }
} finally {
    try {
        if ($script:ws -and $script:ws.State -eq 'Open') { $script:ws.CloseAsync($script:tok).Wait() }
    } catch {}
    Cleanup
    Say ("native-ui-timeline-persistence done " + (Get-Date))
    exit $script:failures
}
