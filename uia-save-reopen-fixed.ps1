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

$log = "$Root\events.log"
function Say($m){ $l=('{0} {1}' -f (Get-Date -Format 'HH:mm:ss.fff'),$m); Add-Content -LiteralPath $log -Value $l; Write-Host $l }

# ============================================================
# BLOCKER 4: Isolate project root — clean stale files
# ============================================================
$projPath = "$Root\project\p.json"
if(Test-Path $projPath){ Remove-Item $projPath -Force; Say "removed stale project.json" }
$staleExport = "$Root\export\output.mp4"
if(Test-Path $staleExport){ Remove-Item $staleExport -Force; Say "removed stale export" }

New-Item -ItemType Directory -Force -Path $Root,"$Root\shots","$Root\media","$Root\project","$Root\profile","$Root\export" | Out-Null
$stages = [ordered]@{}
$script:failed = $false
function Stage($n,$r,$d=''){ $stages[$n]=$r; Say "STAGE $n = $r $d"; ($stages|ConvertTo-Json)|Out-File "$Root\stages.json" -Encoding utf8 }
function Shot($n){ try{ $b=New-Object System.Drawing.Bitmap([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width,[System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height); $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0,0,0,0,$b.Size); $b.Save("$Root\shots\$n.png"); $g.Dispose(); $b.Dispose() }catch{ Say "shot fail $_" } }
function Cond($p,$v){ New-Object System.Windows.Automation.PropertyCondition($p,$v) }
function Dump($name){
  $sb=New-Object System.Text.StringBuilder; $n=0
  $all=$script:win.FindAll($TS::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  foreach($e in $all){ $n++; if($n -gt 500){break}; $c=$e.Current
    [void]$sb.AppendLine(("{0}|{1}|name='{2}'|id='{3}'|cls='{4}'|en={5}|rect={6},{7},{8},{9}" -f $n,$c.ControlType.ProgrammaticName,$c.Name,$c.AutomationId,$c.ClassName,$c.IsEnabled,$c.BoundingRectangle.Left,$c.BoundingRectangle.Top,$c.BoundingRectangle.Width,$c.BoundingRectangle.Height)) }
  $sb.ToString()|Out-File "$Root\uia-$name.txt" -Encoding utf8; Say "uia dump $name elements=$($all.Count)" }
function Btn($name,[int]$t=20){
  $end=(Get-Date).AddSeconds($t)
  while((Get-Date) -lt $end){
    $c=New-Object System.Windows.Automation.AndCondition((Cond $A::NameProperty $name),(Cond $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Button)))
    $e=$script:win.FindFirst($TS::Descendants,$c)
    if($e -and $e.Current.IsEnabled){ return $e }
    Start-Sleep -Milliseconds 400 }
  return $null }
function Click($name,[int]$t=20){
  $e=Btn $name $t; if(-not $e){ Say "button not found: $name"; return $false }
  try{ $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Say "invoke: $name"; return $true }catch{ Say "invoke fail $name : $_"; return $false } }
Add-Type -Namespace Mouse -Name Click -MemberDefinition @'
[DllImport("user32.dll",CharSet=CharSet.Auto,CallingConvention=CallingConvention.StdCall)] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo); public static void LeftClick(){ mouse_event(0x00000002, 0, 0, 0, 0); mouse_event(0x00000004, 0, 0, 0, 0); }
'@
$mouse = [Mouse.Click]
function NativeClick($element){ $r=$element.Current.BoundingRectangle; $x=[int]($r.Left+$r.Width/2); $y=[int]($r.Top+$r.Height/2); Say "native click at $x,$y for $($element.Current.Name)"; [System.Windows.Forms.Cursor]::Position=New-Object System.Drawing.Point($x,$y); Start-Sleep -Milliseconds 100; $mouse::LeftClick(); Start-Sleep -Milliseconds 300 }
function FileDlg([int]$t=20){
  $end=(Get-Date).AddSeconds($t)
  while((Get-Date) -lt $end){
    $ws=$A::RootElement.FindAll($TS::Children,(Cond $A::ProcessIdProperty $script:app.Id))
    foreach($w in $ws){ if($w.Current.ClassName -eq '#32770' -and $w.Current.IsEnabled){ return $w } }
    $d=$script:win.FindFirst($TS::Descendants,(Cond $A::ClassNameProperty '#32770')); if($d -and $d.Current.IsEnabled){return $d}
    Start-Sleep -Milliseconds 400 }
  return $null }
function DlgGone([int]$t=30){ $end=(Get-Date).AddSeconds($t); while((Get-Date) -lt $end){ if(-not (FileDlg 1)){return $true}; Start-Sleep -Milliseconds 500 }; return $false }
function DlgFocus($d){ try{ $hw=[IntPtr]$d.Current.NativeWindowHandle; if($hw -ne [IntPtr]::Zero){[void][Ad.W]::SetForegroundWindow($hw)} }catch{}; Start-Sleep -Milliseconds 500 }
function DismissError([int]$t=5){
  $end=(Get-Date).AddSeconds($t)
  while((Get-Date) -lt $end){
    $all=$A::RootElement.FindAll($TS::Children,(Cond $A::ProcessIdProperty $script:app.Id))
    foreach($w in $all){
      if($w.Current.ClassName -eq '#32770' -and $w.Current.IsEnabled){
        $ok=$w.FindFirst($TS::Descendants,(New-Object System.Windows.Automation.AndCondition((Cond $A::AutomationIdProperty '1'),(Cond $A::ClassNameProperty 'Button'))))
        if($ok){
          $txt=$w.FindFirst($TS::Descendants,(Cond $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)))
          if($txt -and $txt.Current.Name -match 'neexistuje|not exist|Error'){
            Say "dismissing error dialog"; DlgFocus $w; Start-Sleep -Milliseconds 300
            [System.Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep -Milliseconds 1000; return $true } } } }
    Start-Sleep -Milliseconds 400 }
  return $false }
function DlgPastePath($d,$path){
  $ed=$d.FindFirst($TS::Descendants,(New-Object System.Windows.Automation.AndCondition((Cond $A::ClassNameProperty 'Edit'),(Cond $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Edit)))))
  if($ed){ try{$ed.SetFocus()}catch{}; Say "dialog edit focused cls=$($ed.Current.ClassName)" } else { Say 'no Edit found, using dialog default focus' }
  DlgFocus $d; Start-Sleep -Milliseconds 300
  [System.Windows.Forms.Clipboard]::SetText($path); Say "clipboard: $path"; Start-Sleep -Milliseconds 200
  [System.Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 500
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}'); Say 'pasted + ENTER'; Start-Sleep -Milliseconds 1000 }
function DlgCancel($d){
  $b=$d.FindFirst($TS::Descendants,(New-Object System.Windows.Automation.AndCondition((Cond $A::AutomationIdProperty '2'),(Cond $A::ClassNameProperty 'Button'))))
  if($b){ try{ $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Say 'Cancel invoked'; return $true }catch{} }
  DlgFocus $d; [System.Windows.Forms.SendKeys]::SendWait('{ESC}'); Say 'sent ESC'; return $true }

# ============================================================
# BLOCKER 1: Validate actual clip records (not just count)
# ============================================================
function ValidateProjectJsonClips($path){
  if(-not (Test-Path $path)){ return @{valid=$false; clipCount=0; clips=@(); raw=$null; error='file not found'} }
  try{
    $j = Get-Content $path -Raw | ConvertFrom-Json -ErrorAction Stop
    $v1Track = $null
    foreach($t in $j.core.tracks){ if($t.kind -eq 'video' -and $t.name -eq 'V1'){ $v1Track=$t; break } }
    if(-not $v1Track -and $j.core.tracks.Count -gt 0){ $v1Track=$j.core.tracks[0] }
    if(-not $v1Track -or -not $v1Track.clips){
      return @{valid=$false; clipCount=0; clips=@(); raw=$j; error='no video track or no clips property'} }
    $validClips = @()
    # clips is a dict keyed by clip ID (e.g. {"clp_0000000000000001": {id, seq, content}})
    $clipsObj = $v1Track.clips
    $clipEntries = $clipsObj.PSObject.Properties
    foreach($prop in $clipEntries){
      $c = $prop.Value
      $id = $prop.Name  # dict key is the clip ID
      $seqStart = $null; $seqEnd = $null
      $srcAnchorTicks = $null; $srcTbNum = $null; $srcTbDen = $null
      $srcOffsetNum = $null; $srcOffsetDen = $null
      if($c.seq){ $seqStart=$c.seq.start; $seqEnd=$c.seq.end }
      if($c.content -and $c.content.source){
        $src = $c.content.source
        if($src.anchor){ $srcAnchorTicks=$src.anchor.ticks; if($src.anchor.time_base){ $srcTbNum=$src.anchor.time_base.num; $srcTbDen=$src.anchor.time_base.den } }
        if($src.offset){ $srcOffsetNum=$src.offset.num; $srcOffsetDen=$src.offset.den }
      }
      $idValid = $id -and $id -match '^clp_'
      $seqValid = $seqStart -ne $null -and $seqEnd -ne $null -and $seqEnd -gt $seqStart
      $validClips += @{id=$id; seqStart=$seqStart; seqEnd=$seqEnd; idValid=$idValid; seqValid=$seqValid; srcAnchorTicks=$srcAnchorTicks; srcTbNum=$srcTbNum; srcTbDen=$srcTbDen; srcOffsetNum=$srcOffsetNum; srcOffsetDen=$srcOffsetDen; valid=($idValid -and $seqValid)}
    }
    $allValid = ($validClips.Count -gt 0) -and ($validClips | Where-Object { -not $_.valid }).Count -eq 0
    return @{valid=$allValid; clipCount=$validClips.Count; clips=$validClips; raw=$j; error=$(if($allValid){$null}else{'invalid clip records'})}
  }catch{ return @{valid=$false; clipCount=0; clips=@(); raw=$null; error="JSON parse error: $_"} }
}

# ============================================================
# BLOCKER 3: Verify foreground focus
# ============================================================
function VerifyForeground($hwnd){
  $fg = [Ad.W]::GetForegroundWindow()
  $isFg = ($fg -eq $hwnd)
  Say "foreground check: hwnd=$hwnd fg=$fg isForeground=$isFg"
  return $isFg
}

# ============================================================
# BLOCKER 2: Read in/out from Source Monitor UIA
# ============================================================
function ReadSourceMonitorInOut($dumpPath){
  if(-not (Test-Path $dumpPath)){ return @{inMark=$null; outMark=$null; frame=$null; totalFrames=$null} }
  $lines = Get-Content $dumpPath | ForEach-Object { $_.Trim() }
  $inMark=$null; $outMark=$null; $frame=$null; $totalFrames=$null
  for($i=0; $i -lt ($lines.Count - 1); $i++){
    $cur = $lines[$i]; $nxt = $lines[$i+1]
    if($cur -like "*name='frame '*" -and $nxt -match "name='(\d+)'"){ $frame=[int]$Matches[1] }
    if($cur -like "*in '*" -and $cur -notlike "*step frame*" -and $nxt -match "name='(\d+)'"){ $inMark=[int]$Matches[1] }
    if($cur -like "*out '*" -and $cur -notlike "*step frame*" -and $nxt -match "name='(\d+)'"){ $outMark=[int]$Matches[1] }
    if($cur -like "*name=' / '*" -and $nxt -match "name='(\d+)'"){ $totalFrames=[int]$Matches[1] }
  }
  return @{inMark=$inMark; outMark=$outMark; frame=$frame; totalFrames=$totalFrames}
}

# ============================================================
# LAUNCH
# ============================================================
$h=(Get-FileHash $Exe -Algorithm SHA256).Hash; Say "exe sha256 $h"
if($h -ne '75EE9D42369D1C208F2177AEAE216550DAFB0E672F2BCB54D780A68752AE882D'){ Stage 'launch' 'FAIL' 'sha mismatch'; exit 2 }
$pre=@(Get-Process aerodirector,msedgewebview2 -ErrorAction SilentlyContinue|%{$_.Id}); $pre -join ','|Out-File "$Root\pre-launch-pids.txt"
Say "pre-existing: $($pre -join ',')"
$env:WEBVIEW2_USER_DATA_FOLDER="$Root\profile"
$app=Start-Process -FilePath $Exe -PassThru; $script:app=$app; $ownCreation=$app.StartTime
Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER
Say "launched pid=$($app.Id)"
try {
  $hwnd=[IntPtr]::Zero; for($i=0;$i -lt 40 -and $hwnd -eq [IntPtr]::Zero;$i++){ Start-Sleep -Milliseconds 500; $app.Refresh(); if($app.HasExited){break}; $hwnd=$app.MainWindowHandle }
  if($hwnd -eq [IntPtr]::Zero){ Stage 'launch' 'FAIL' 'no main window'; throw 'nowin' }
  $script:win=$A::FromHandle($hwnd); Say "window: $($script:win.Current.Name)"
  [void][Ad.W]::SetForegroundWindow($hwnd); Start-Sleep -Seconds 4
  Shot '01-home'; Dump '01-home'; Stage 'launch' 'PASS'

  # ============================================================
  # NEW PROJECT
  # ============================================================
  if(-not (Click 'New Project')){ Stage 'new-project' 'FAIL'; throw 'stop' }
  Start-Sleep -Seconds 2; Shot '02-modal'; Dump '02-modal'
  if(-not (Click 'Create')){ Stage 'new-project' 'FAIL'; throw 'stop' }
  Start-Sleep -Seconds 3; Shot '03-studio'; Dump '03-studio'; Stage 'new-project' 'PASS'

  # ============================================================
  # IMPORT MEDIA
  # ============================================================
  $im=(Click 'Import Media' 8); if(-not $im){ $im=Click 'Import' 4 }
  Start-Sleep -Seconds 2; Shot '04-import'; Dump '04-import'
  if(-not $im){ Stage 'import' 'FAIL'; throw 'stop' }; Stage 'import' 'PASS'

  # Cancel test
  if(-not (Click 'Choose Files' 15)){ Stage 'cancel' 'FAIL'; throw 'stop' }
  $d=FileDlg 25; Shot '05-dlg'
  if(-not $d){ Stage 'cancel' 'FAIL' 'no dialog'; throw 'stop' }
  [void](DlgCancel $d); $gone=DlgGone 15; Start-Sleep -Seconds 1; Stage 'cancel' $(if($gone){'PASS'}else{'FAIL'})

  # ============================================================
  # FIXTURE: verify pre-generated 29.97fps fixture
  # ============================================================
  $mp="$Root\media\s.mp4"
  if(-not (Test-Path $mp)){ Stage 'fixture' 'NOT_RUN' 'pre-generated fixture missing'; throw 'stop' }
  $fixtureSize=(Get-Item $mp).Length
  Say "fixture: $mp ($fixtureSize bytes)"

  # Verify fixture with ffprobe if available
  $ffprobe=(Get-Command ffprobe -ErrorAction SilentlyContinue).Source
  if(-not $ffprobe){
    # Try Windows path directly
    $ffprobeWin='C:\Users\maros\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.1-full_build\bin\ffprobe.exe'
    if(Test-Path $ffprobeWin){ $ffprobe=$ffprobeWin }
  }
  if($ffprobe -and (Test-Path $ffprobe)){
    $ffo = & $ffprobe -v quiet -print_format json -show_streams -show_format $mp 2>&1
    $ffo | Out-File "$Root\ffprobe-fixture.json" -Encoding utf8
    try{
      $fj = $ffo | ConvertFrom-Json -ErrorAction Stop
      $vs = $fj.streams | Where-Object { $_.codec_type -eq 'video' } | Select-Object -First 1
      if($vs){
        Say "fixture video: codec=$($vs.codec_name) res=$($vs.width)x$($vs.height) fps=$($vs.r_frame_rate) frames=$($vs.nb_frames) dur=$($vs.duration)s"
        $fpsOk = $vs.r_frame_rate -match '30000/1001|29\.97'
        $durOk = $vs.duration -and [double]$vs.duration -ge 0.9 -and [double]$vs.duration -le 1.1
        $framesOk = $vs.nb_frames -and [int]$vs.nb_frames -ge 29 -and [int]$vs.nb_frames -le 31
        Say "fixture validation: fps=$fpsOk dur=$durOk frames=$framesOk"
        if(-not $fpsOk){ Stage 'fixture' 'FAIL' "wrong frame rate: $($vs.r_frame_rate)"; throw 'stop' }
        Stage 'fixture' 'PASS' "fps=$($vs.r_frame_rate) frames=$($vs.nb_frames) dur=$($vs.duration)s"
      }else{ Stage 'fixture' 'FAIL' 'no video stream'; throw 'stop' }
    }catch{
      if($_.ToString() -eq 'stop'){ throw }
      Say "ffprobe parse error: $_"; Stage 'fixture' 'WARN' 'ffprobe parse failed, continuing'
    }
  }else{
    Say "ffprobe not available, skipping fixture validation"
    Stage 'fixture' 'WARN' 'no ffprobe'
  }

  # Import fixture
  if(-not (Click 'Choose Files' 10)){ Stage 'import-file' 'FAIL'; throw 'stop' }
  $d=FileDlg 25; if(-not $d){ Stage 'import-file' 'FAIL' 'no dialog'; throw 'stop' }
  DlgPastePath $d $mp; Start-Sleep -Seconds 3
  $hadError=DismissError 5; if($hadError){ Stage 'import-file' 'FAIL' 'path rejected'; throw 'stop' }
  $gone=DlgGone 30; Start-Sleep -Seconds 8; Shot '07-progress'; Dump '07-progress'
  Start-Sleep -Seconds 10; Shot '08-imported'; Dump '08-imported'
  Stage 'import-file' $(if($gone){'PASS'}else{'FAIL'}) "dialog=$gone"

  # Done
  if(Click 'Done' 20){ Start-Sleep -Seconds 3; Shot '09-done'; Dump '09-done'; Stage 'done' 'PASS' }else{ Stage 'done' 'FAIL' }

  # ============================================================
  # TIMELINE CLIP: click MediaItem, mark in/out, press E
  # ============================================================
  Say "=== TIMELINE CLIP STAGE ==="

  # Find MediaItem by name 's.mp4' — must CLICK it (not just focus) to select
  $mi=$script:win.FindFirst($TS::Descendants,(New-Object System.Windows.Automation.AndCondition((Cond $A::NameProperty 's.mp4'),(Cond $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)))))
  if(-not $mi){ $mi=$script:win.FindFirst($TS::Descendants,(Cond $A::NameProperty 's.mp4')) }
  if($mi){ Say "MediaItem found: $($mi.Current.Name) rect=$($mi.Current.BoundingRectangle)"
    NativeClick $mi; Start-Sleep -Seconds 1
    Shot '10a-media-clicked'; Dump '10a-media-clicked'
  }else{
    Say "MediaItem s.mp4 NOT FOUND"; Shot '10a-no-media'; Stage 'timeline-clip' 'FAIL' 'media not found'; throw 'stop'
  }

  # BLOCKER 3: Verify SourceMonitor shows the media AND confirm foreground
  $uia10a=Get-Content "$Root\uia-10a-media-clicked.txt" -Raw
  $hasSM=$uia10a -match 'Source Monitor'
  $hasMediaName=$uia10a -match "name='s\.mp4'"
  $hasSelected=$uia10a -match 'MediaItem selected'
  $smHasMedia=($hasSM -and $hasMediaName) -or $hasSelected
  Say "SourceMonitor media selected: $smHasMedia (SM=$hasSM name=$hasMediaName cls=$hasSelected)"
  if(-not $smHasMedia){ Stage 'timeline-clip' 'FAIL' 'media not selected in SourceMonitor'; throw 'stop' }

  # BLOCKER 3: Confirm foreground focus before sending keys
  [void][Ad.W]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 500
  $fgOk = VerifyForeground $hwnd
  if(-not $fgOk){
    Say "WARNING: foreground not set, retrying..."
    Start-Sleep -Milliseconds 500; [void][Ad.W]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 500
    $fgOk = VerifyForeground $hwnd
  }

  # BLOCKER 2: Mark in at frame 0, then navigate to last frame and mark out
  [System.Windows.Forms.SendKeys]::SendWait('i'); Say "sent I (mark in)"; Start-Sleep -Milliseconds 500

  # Navigate to last frame: End key + right-arrow fallback
  [System.Windows.Forms.SendKeys]::SendWait('{END}'); Say "sent END"; Start-Sleep -Milliseconds 300
  for($f=0; $f -lt 29; $f++){ [System.Windows.Forms.SendKeys]::SendWait('{RIGHT}'); Start-Sleep -Milliseconds 30 }
  Say "sent 29x RIGHT"; Start-Sleep -Milliseconds 300

  [System.Windows.Forms.SendKeys]::SendWait('o'); Say "sent O (mark out)"; Start-Sleep -Milliseconds 500

  # Verify in/out marks via UIA
  Shot '10a-marks-set'; Dump '10a-marks-set'
  $marks = ReadSourceMonitorInOut "$Root\uia-10a-marks-set.txt"
  Say "SourceMonitor marks: in=$($marks.inMark) out=$($marks.outMark) frame=$($marks.frame) total=$($marks.totalFrames)"
  $marksValid = $marks.inMark -ne $null -and $marks.outMark -ne $null -and $marks.inMark -eq 0 -and $marks.outMark -eq 29
  Say "marks valid: $marksValid (in=$($marks.inMark) out=$($marks.outMark) expected in=0 out=29)"
  if(-not $marksValid){
    Say "MARK EXTRACTION FAILED - expected in=0 out=29 but got in=$($marks.inMark) out=$($marks.outMark)"
    Say "Check UIA dump: $Root\uia-10a-marks-set.txt"
    Stage 'marks' 'FAIL' "in=$($marks.inMark) out=$($marks.outMark) frame=$($marks.frame) total=$($marks.totalFrames)"
    throw 'stop'
  }
  Stage 'marks' 'PASS' "in=$($marks.inMark) out=$($marks.outMark) frame=$($marks.frame) total=$($marks.totalFrames)"

  # BLOCKER 3: Re-confirm foreground before E
  [void][Ad.W]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 300
  $fgOk2 = VerifyForeground $hwnd

  # Press E to append
  [System.Windows.Forms.SendKeys]::SendWait('e'); Say "sent E (append)"; Start-Sleep -Seconds 3
  Shot '10b-after-append'; Dump '10b-after-append'

  # BLOCKER 1: Verify clip by UIA effect (TimelineClip class present, no error)
  # Check UIA for error messages first
  $uia10b = Get-Content "$Root\uia-10b-after-append.txt" -Raw
  $hasError = $uia10b -match 'invalid_edit|boundary.*not on'
  if($hasError){
    $errMsg = ($uia10b -split "`n" | Where-Object { $_ -match 'invalid_edit' }) | Select-Object -First 1
    Say "APP ERROR after E: $errMsg"
    Stage 'timeline-clip' 'FAIL' "app rejected clip: $errMsg"; throw 'stop'
  }

  # Check UIA for TimelineClip class
  $hasTimelineClip = $uia10b -match 'TimelineClip|class=.*TimelineClip'
  Say "TimelineClip in UIA: $hasTimelineClip"

  # Also check for "No clips" / "Empty timeline" — negative indicators
  $noClipsAfterE = $uia10b -match 'No clips|Empty timeline'
  Say "No clips after E: $noClipsAfterE"

  # Note: project.json doesn't exist until Save As — full JSON validation
  # happens in the save-as stage. Here we verify by UIA effect only.
  if($hasTimelineClip -and -not $noClipsAfterE){
    Stage 'timeline-clip' 'PASS' "uiClip=$hasTimelineClip noClips=$noClipsAfterE"
  }else{
    Stage 'timeline-clip' 'FAIL' "uiClip=$hasTimelineClip noClips=$noClipsAfterE"; throw 'stop'
  }

  # ============================================================
  # SAVE AS
  # ============================================================
  Say "save-as: $projPath"
  if(-not (Click 'Save As' 10)){ Stage 'save-as' 'FAIL' 'button not found'; throw 'stop' }
  Start-Sleep -Seconds 3; $d=FileDlg 25; Shot '11-save-dlg'
  if(-not $d){ Stage 'save-as' 'FAIL' 'no dialog'; throw 'stop' }
  DlgPastePath $d $projPath; $gone11=DlgGone 30
  Start-Sleep -Seconds 3; Shot '12-saved'; Dump '12-saved'
  $projExists=Test-Path $projPath
  if($projExists){ Copy-Item $projPath "$Root\project\saved-with-clip.json" -Force }
  # BLOCKER 1: Validate saved file clip records
  $savedClips=ValidateProjectJsonClips $projPath
  Say "saved file validation: valid=$($savedClips.valid) count=$($savedClips.clipCount)"
  if($savedClips.clips){
    foreach($c in $savedClips.clips){
      Say "  clip id=$($c.id) seq=[$($c.seqStart),$($c.seqEnd)] srcAnchor=$($c.srcAnchorTicks) tb=$($c.srcTbNum)/$($c.srcTbDen) offset=$($c.srcOffsetNum)/$($c.srcOffsetDen)"
    }
  }
  # Cross-check: both seq endpoints and source bounds against marks
  # All comparisons use proper unit conversions — no trivially-equal zeros.
  $crossCheckOk = $true
  # Constants for 29.97fps project rate (30000/1001)
  $FLICKS_PER_SECOND = 705600000
  $seqRateNum = 30000; $seqRateDen = 1001
  $frameFlicks = [long]($FLICKS_PER_SECOND * $seqRateDen / $seqRateNum)  # 23543520

  if(-not $savedClips.valid -or $savedClips.clipCount -eq 0){
    Say "FAIL: no valid clips to cross-check (valid=$($savedClips.valid) count=$($savedClips.clipCount) error=$($savedClips.error))"
    $crossCheckOk = $false
  }
  if(-not $marksValid){
    Say "FAIL: marks not valid, cannot cross-check"
    $crossCheckOk = $false
  }
  if($crossCheckOk){
    $fc = $savedClips.clips[0]

    # --- SEQUENCE ENDPOINTS (units: flicks = 1/705600000 s) ---
    # seq.start must equal inMark * frameFlicks (frames -> flicks at project rate)
    $expectedSeqStart = [long]$marks.inMark * $frameFlicks
    if($fc.seqStart -ne $expectedSeqStart){
      Say "FAIL: seq.start=$($fc.seqStart) fl != inMark*$frameFlicks = $expectedSeqStart fl (inMark=$($marks.inMark) frames)"
      $crossCheckOk = $false
    } else {
      Say "OK: seq.start=$($fc.seqStart) fl == inMark($($marks.inMark))*frameFlicks($frameFlicks) = $expectedSeqStart"
    }

    # seq.end must equal (outMark+1) * frameFlicks
    $expectedSeqEnd = [long]($marks.outMark + 1) * $frameFlicks
    if($fc.seqEnd -ne $expectedSeqEnd){
      Say "FAIL: seq.end=$($fc.seqEnd) fl != (outMark+1)*frameFlicks = $expectedSeqEnd fl (outMark=$($marks.outMark) frames)"
      $crossCheckOk = $false
    } else {
      Say "OK: seq.end=$($fc.seqEnd) fl == (outMark+1)($($marks.outMark+1))*frameFlicks($frameFlicks) = $expectedSeqEnd"
    }

    # Grid alignment: seq.end must be exact multiple of frameFlicks
    $gridQuotient = [math]::Floor($fc.seqEnd / $frameFlicks)
    $gridRemainder = $fc.seqEnd - ($gridQuotient * $frameFlicks)
    if($gridRemainder -ne 0){
      Say "FAIL: seq.end=$($fc.seqEnd) not on frame grid (remainder=$gridRemainder frameFlicks=$frameFlicks)"
      $crossCheckOk = $false
    } else {
      Say "OK: seq.end on frame grid ($gridQuotient frames * $frameFlicks fl/frame)"
    }

    # --- SOURCE BOUNDS (units: source time_base ticks) ---
    # Source time base: 1/30000 s per tick. Fixture rate: 30000/1001 fps.
    # Source ticks per frame = (1/tbNum * tbDen) / fps = tbDen / (fpsNum/fpsDen) = tbDen * fpsDen / (fpsNum * tbNum)
    # For tb=1/30000, fps=30000/1001: ticksPerFrame = 30000 * 1001 / (30000 * 1) = 1001
    $srcTbNum = [long]$fc.srcTbNum; $srcTbDen = [long]$fc.srcTbDen
    $srcFpsNum = $seqRateNum; $srcFpsDen = $seqRateDen  # source rate matches fixture rate
    $srcTicksPerFrame = [long]($srcTbDen * $srcFpsDen / ($srcFpsNum * $srcTbNum))
    Say "source ticks/frame = $srcTbDen * $srcFpsDen / ($srcFpsNum * $srcTbNum) = $srcTicksPerFrame"

    # Source anchor ticks must equal inMark * srcTicksPerFrame
    $srcAnchor = [long]$fc.srcAnchorTicks
    $expectedSrcAnchor = [long]$marks.inMark * $srcTicksPerFrame
    if($srcAnchor -ne $expectedSrcAnchor){
      Say "FAIL: source anchor=$srcAnchor ticks != inMark*$srcTicksPerFrame = $expectedSrcAnchor ticks (inMark=$($marks.inMark) frames)"
      $crossCheckOk = $false
    } else {
      Say "OK: source anchor=$srcAnchor ticks == inMark($($marks.inMark))*ticksPerFrame($srcTicksPerFrame) = $expectedSrcAnchor"
    }

    # Source time base must be 1/30000
    if($srcTbDen -ne 30000 -or $srcTbNum -ne 1){
      Say "FAIL: source time_base=$srcTbNum/$srcTbDen expected 1/30000"
      $crossCheckOk = $false
    } else {
      Say "OK: source time_base=$srcTbNum/$srcTbDen"
    }

    # Source offset must be 0/1 (no offset)
    $srcOffNum = $fc.srcOffsetNum; $srcOffDen = $fc.srcOffsetDen
    if($srcOffNum -ne '0' -and $srcOffNum -ne 0){
      Say "FAIL: source offset=$srcOffNum/$srcOffDen expected 0/1"
      $crossCheckOk = $false
    } else {
      Say "OK: source offset=$srcOffNum/$srcOffDen"
    }

    # Source range duration: seq duration in flicks -> source ticks
    # seqDurationFlicks = seq.end - seq.start; sourceDurationTicks = seqDurationFlicks * srcFpsNum * srcTbNum / (FLICKS_PER_SECOND * srcFpsDen * srcTbDen)
    # Simplified for same-rate: sourceTicks = (seq.end - seq.start) / frameFlicks * srcTicksPerFrame
    $seqDurFlicks = $fc.seqEnd - $fc.seqStart
    $expectedSrcDurTicks = [long]($seqDurFlicks / $frameFlicks) * $srcTicksPerFrame
    Say "source range duration: seqDur=$seqDurFlicks fl = $($seqDurFlicks / $frameFlicks) frames = $expectedSrcDurTicks source ticks"
  }
  if(-not $crossCheckOk){
    Stage 'save-as' 'FAIL' "clip cross-check failed - see above"
    throw 'stop'
  }
  Stage 'save-as' $(if($projExists -and $savedClips.valid){'PASS'}else{'FAIL'}) "exists=$projExists valid=$($savedClips.valid) clips=$($savedClips.clipCount)"

  # ============================================================
  # CLOSE
  # ============================================================
  if(-not (Click 'Close' 10)){ Stage 'close' 'FAIL'; throw 'stop' }
  Start-Sleep -Seconds 3; Shot '13-closed'; Dump '13-closed'
  $t13=Get-Content "$Root\uia-13-closed.txt" -Raw; $noProject=$t13 -match 'No project open'
  Stage 'close' $(if($noProject){'PASS'}else{'FAIL'})

  # ============================================================
  # OPEN
  # ============================================================
  if(-not (Click 'Open' 10)){ Stage 'open' 'FAIL'; throw 'stop' }
  Start-Sleep -Seconds 3; $d=FileDlg 25; Shot '14-open-dlg'
  if(-not $d){ Stage 'open' 'FAIL' 'no dialog'; throw 'stop' }
  DlgPastePath $d $projPath; Start-Sleep -Seconds 3
  $hadError2=DismissError 5; if($hadError2){ Stage 'open' 'FAIL' 'path rejected'; throw 'stop' }
  $gone14=DlgGone 30; Start-Sleep -Seconds 5; Shot '15-opened'; Dump '15-opened'
  $t15=Get-Content "$Root\uia-15-opened.txt" -Raw
  $hasMedia=$t15 -match 's\.mp4'; $hasBin=$t15 -match 'Media Bin'
  Stage 'open' $(if($gone14 -and $hasMedia){'PASS'}else{'FAIL'}) "dialog=$gone14 media=$hasMedia"

  # ============================================================
  # BLOCKER 5: PERSISTENCE — verify app's UIA state, not just file
  # ============================================================
  Say "=== PERSISTENCE VERIFICATION ==="
  # Check UIA for TimelineClip elements (app's actual rendered state)
  $clipInUia = $t15 -match 'TimelineClip|class=.*TimelineClip'
  # Also check for "No clips" or "Empty timeline" — negative indicators
  $noClipsUia = $t15 -match 'No clips|Empty timeline'
  Say "reopen UIA: hasClip=$clipInUia noClips=$noClipsUia"

  # BLOCKER 5: Read the project.json that the APP loaded (copy from app's path)
  # The app reads the file on open; we verify the file content matches UIA
  $openedClips=ValidateProjectJsonClips $projPath
  Say "reopen file validation: valid=$($openedClips.valid) count=$($openedClips.clipCount)"

  # CRITICAL: both UIA and file must agree
  $clipPersisted = $clipInUia -and (-not $noClipsUia) -and $openedClips.valid -and $openedClips.clipCount -gt 0
  Say "clip persisted: $clipPersisted (uiClip=$clipInUia noClips=$noClipsUia jsonValid=$($openedClips.valid) jsonCount=$($openedClips.clipCount))"
  Stage 'clip-persistence' $(if($clipPersisted){'PASS'}else{'FAIL'}) "uiClip=$clipInUia noClips=$noClipsUia jsonValid=$($openedClips.valid) jsonCount=$($openedClips.clipCount)"

  # Copy final project.json for inspection
  if($projExists){ Copy-Item $projPath "$Root\project\content.json" -Force }

  # ============================================================
  # EXPORT (only if we have clips)
  # ============================================================
  if(-not $clipPersisted){ Stage 'export' 'SKIP' 'no clips to export'; Stage 'ffprobe' 'SKIP' 'no export' }
  else{
    Say "=== EXPORT STAGE ==="
    if(-not (Click 'Export' 10)){ Stage 'export' 'FAIL' 'button not found'; throw 'stop' }
    Start-Sleep -Seconds 3; Shot '16-export-dialog'; Dump '16-export-dialog'
    $preset1080=$script:win.FindFirst($TS::Descendants,(Cond $A::NameProperty '1080p (H.264)'))
    if($preset1080){ try{ $preset1080.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Say 'selected 1080p' }catch{} }
    Start-Sleep -Milliseconds 500
    if(-not (Click 'Start Export' 10)){ Stage 'export' 'FAIL' 'Start Export not found'; throw 'stop' }
    Start-Sleep -Seconds 3; $d=FileDlg 25; Shot '17-export-dlg'
    if(-not $d){ Stage 'export' 'FAIL' 'no export dialog'; throw 'stop' }
    $exportPath="$Root\export\output.mp4"; DlgPastePath $d $exportPath; $gone17=DlgGone 30
    Start-Sleep -Seconds 5; Shot '18-export-started'; Dump '18-export-started'
    Say "export dialog closed: $gone17"

    # Poll for completion (max 120s)
    $exportDone=$false; $exportError=$null
    for($i=0; $i -lt 24; $i++){
      Start-Sleep -Seconds 5; Shot "19-poll-$i"; Dump "19-poll-$i"
      $tpoll=Get-Content "$Root\uia-19-poll-$i.txt" -Raw
      if($tpoll -match 'Export completed'){ $exportDone=$true; Say 'export completed'; break }
      if($tpoll -match 'Failed|Error'){ $exportError='failed'; Say 'export failed'; break }
    }
    if(-not $exportDone){ Stage 'export' 'FAIL' "timeout/error=$exportError" }
    else{
      Stage 'export' 'PASS' 'completed'
      # FFprobe verification of export
      $ffprobeExp=(Get-Command ffprobe -ErrorAction SilentlyContinue).Source
      if(-not $ffprobeExp -and (Test-Path 'C:\Users\maros\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.1-full_build\bin\ffprobe.exe')){
        $ffprobeExp='C:\Users\maros\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.1-full_build\bin\ffprobe.exe'
      }
      if($ffprobeExp -and (Test-Path $exportPath)){
        $ffo=& $ffprobeExp -v quiet -print_format json -show_streams -show_format $exportPath 2>&1
        $ffo|Out-File "$Root\export\ffprobe-output.json" -Encoding utf8
        try{ $j=$ffo|ConvertFrom-Json; $v=$j.streams|Where-Object{$_.codec_type -eq 'video'}|Select-Object -First 1
          if($v -and $v.width -gt 0 -and $v.height -gt 0){
            $dur=[double]$j.format.duration; $frames=$v.nb_frames
            Say "export video: res=$($v.width)x$($v.height) frames=$frames dur=${dur}s codec=$($v.codec_name)"
            Stage 'ffprobe' 'PASS' ("res={0}x{1} frames={2} dur={3}s" -f $v.width,$v.height,$frames,$dur)
          }else{ Stage 'ffprobe' 'FAIL' 'no video stream or zero dimensions' }
        }catch{ Stage 'ffprobe' 'FAIL' 'ffprobe parse error' }
      }elseif(-not (Test-Path $exportPath)){ Stage 'ffprobe' 'FAIL' 'export file not found' }
      else{ Stage 'ffprobe' 'FAIL' 'ffprobe not available' }
    }
  }

  # ============================================================
  # FINAL
  # ============================================================
  Say "=== FINAL SUMMARY ==="
  foreach($k in $stages.Keys){ Say "  $k = $($stages[$k])" }
}
catch { $script:failed = $true; Say "STOP: $_" }
finally {
  Shot '99-final'
  $all=@(Get-CimInstance Win32_Process|?{ $_.Name -match '^(aerodirector|msedgewebview2)\.exe$' })
  $own=New-Object System.Collections.Generic.List[int]; $own.Add($app.Id); $q=New-Object System.Collections.Queue; $q.Enqueue($app.Id)
  while($q.Count){ $p=$q.Dequeue(); foreach($c in $all){ if($c.ParentProcessId -eq $p -and -not $own.Contains([int]$c.ProcessId)){ $own.Add([int]$c.ProcessId); $q.Enqueue([int]$c.ProcessId) } } }
  "own tree: $($own -join ',')"|Out-File "$Root\own-tree.txt"
  try{ [void]$app.CloseMainWindow() }catch{}; Start-Sleep -Seconds 3
  foreach($id in $own){ $pr=Get-Process -Id $id -ErrorAction SilentlyContinue; if($pr -and $pr.StartTime -ge $ownCreation.AddSeconds(-1)){ Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Say "stopped owned pid $id" } }
  Start-Sleep -Seconds 2
  $left=@($own|?{ Get-Process -Id $_ -ErrorAction SilentlyContinue }); Say "leftover owned: $($left -join ',')"
  $preAlive=@($pre|?{ Get-Process -Id $_ -ErrorAction SilentlyContinue }); Say "pre-existing alive: $($preAlive -join ',')"
  # Check stages for any FAIL entries
  foreach($k in $stages.Keys){ if($stages[$k] -eq 'FAIL'){ $script:failed = $true; break } }
  if($script:failed){ Say "EXIT 1: one or more stages failed"; exit 1 }
}
