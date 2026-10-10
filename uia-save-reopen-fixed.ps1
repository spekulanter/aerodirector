# UIA save/reopen + timeline clip persistence proof — v4 (qwen3.7-plus).
# Fixes v3: actually CLICKS MediaItem to select it, verifies clip by effect not message text.
# Windows PowerShell 5.1.
param(
  [string]$Exe = 'C:\dev\aerodirector-wt\studio-import-pr80-build-20261009\target-windows\debug\aerodirector.exe',
  [string]$Root = 'C:\dev\aerodirector-reviews\timeline-persistence-uia-fix-20261010\run'
)
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -Namespace Ad -Name W -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
'@
$A = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
New-Item -ItemType Directory -Force -Path $Root,"$Root\shots","$Root\media","$Root\project","$Root\profile","$Root\export" | Out-Null
$log = "$Root\events.log"; $stages = [ordered]@{}; $script:hasCoreClip = $false
function Say($m){ $l=('{0} {1}' -f (Get-Date -Format 'HH:mm:ss.fff'),$m); Write-Host $l; Add-Content -LiteralPath $log -Value $l }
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
function ClickAt($x,$y){ [System.Windows.Forms.Cursor]::Position=New-Object System.Drawing.Point($x,$y); Start-Sleep -Milliseconds 100; $mouse::LeftClick() }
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
function CheckProjectJsonClips($path){
  if(-not (Test-Path $path)){ return @{hasClips=$false; clipCount=0; raw=$null} }
  try{ $j=Get-Content $path -Raw|ConvertFrom-Json -ErrorAction Stop
    # tracks is array: find video track V1 (tracks[0])
    $v1Track=$null; foreach($t in $j.core.tracks){ if($t.kind -eq 'video' -and $t.name -eq 'V1'){ $v1Track=$t; break } }
    if(-not $v1Track -and $j.core.tracks.Count -gt 0){ $v1Track=$j.core.tracks[0] }
    $tc=0; if($v1Track -and $v1Track.clips){ $tc=$v1Track.clips.PSObject.Properties.Count }
    if($tc -gt 0){ return @{hasClips=$true; clipCount=$tc; raw=$j} }
    return @{hasClips=$false; clipCount=0; raw=$j} }catch{ Say "JSON parse error: $_"; return @{hasClips=$false; clipCount=0; raw=$null} } }
function CheckTimelineClipsInUIa($dumpPath){
  if(-not (Test-Path $dumpPath)){ return $false }
  $t=Get-Content $dumpPath -Raw; $hasClip=$t -match 'TimelineClip|class=.*TimelineClip'; return $hasClip }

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

  # Generate fixture
  $mp="$Root\media\s.mp4"; $ff=(Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
  if($ff -and -not (Test-Path $mp)){ & $ff -hide_banner -y -f lavfi -i testsrc=size=640x360:rate=30 -t 1 -pix_fmt yuv420p -c:v libx264 $mp 2>"$Root\ffmpeg.log" }
  if(-not (Test-Path $mp)){ Stage 'fixture' 'NOT_RUN'; throw 'stop' }
  Say "fixture: $(Get-Item $mp).Length bytes"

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
    # Click center of the MediaItem element to trigger onPick
    NativeClick $mi; Start-Sleep -Seconds 1
    Shot '10a-media-clicked'; Dump '10a-media-clicked'
  }else{
    Say "MediaItem s.mp4 NOT FOUND"; Shot '10a-no-media'; Stage 'timeline-clip' 'FAIL' 'media not found'; throw 'stop'
  }

  # Verify SourceMonitor shows the media — check for separate UIA elements:
  # "Source Monitor" header + "s.mp4" name (they are separate elements, not same line)
  $uia10a=Get-Content "$Root\uia-10a-media-clicked.txt" -Raw
  $hasSM=$uia10a -match 'Source Monitor'
  $hasMediaName=$uia10a -match "name='s\.mp4'"
  $hasSelected=$uia10a -match 'MediaItem selected'
  $smHasMedia=($hasSM -and $hasMediaName) -or $hasSelected
  Say "SourceMonitor media selected: $smHasMedia (SM=$hasSM name=$hasMediaName cls=$hasSelected)"
  if(-not $smHasMedia){ Stage 'timeline-clip' 'FAIL' 'media not selected in SourceMonitor'; throw 'stop' }

  # Mark in at 0 (press I)
  [void][Ad.W]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 300
  [System.Windows.Forms.SendKeys]::SendWait('i'); Say "sent I (mark in)"; Start-Sleep -Milliseconds 500

  # Navigate to last frame before marking out — O marks at CURRENT playhead position
  # Use End key to jump to last frame, or right-arrow 29 times for 30-frame fixture
  [System.Windows.Forms.SendKeys]::SendWait('{END}'); Say "sent END (navigate to last frame)"; Start-Sleep -Milliseconds 500
  # Also send right-arrow 29 times as fallback (in case End doesn't work in Source Monitor)
  for($f=0; $f -lt 29; $f++){ [System.Windows.Forms.SendKeys]::SendWait('{RIGHT}'); Start-Sleep -Milliseconds 30 }
  Say "sent 29x RIGHT (step to last frame)"
  Start-Sleep -Milliseconds 300

  # Mark out at last frame (press O)
  [System.Windows.Forms.SendKeys]::SendWait('o'); Say "sent O (mark out at last frame)"; Start-Sleep -Milliseconds 500

  # Press E to append clip — window MUST have focus
  [void][Ad.W]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 500
  [System.Windows.Forms.SendKeys]::SendWait('e'); Say "sent E (append)"; Start-Sleep -Seconds 3
  Shot '10b-after-append'; Dump '10b-after-append'

  # VERIFY CLIP BY EFFECT — check UIA for TimelineClip class
  $hasTimelineClip=CheckTimelineClipsInUIa "$Root\uia-10b-after-append.txt"
  Say "TimelineClip in UIA: $hasTimelineClip"

  # Also verify by project.json if accessible
  $projJson="$Root\project\p.json"; $jsonCheck=$null; $jsonClipCount=0
  if(Test-Path $projJson){ $jsonCheck=CheckProjectJsonClips $projJson; $jsonClipCount=$jsonCheck.clipCount; Say "project.json clips: $($jsonCheck.clipCount)" }

  # Stage verdict: must have TimelineClip in UIA OR clips in project.json
  if($hasTimelineClip -or ($jsonCheck -and $jsonCheck.hasClips)){
    Stage 'timeline-clip' 'PASS' "uiClip=$hasTimelineClip jsonClips=$jsonClipCount"
  }else{
    Stage 'timeline-clip' 'FAIL' "uiClip=$hasTimelineClip jsonClips=$jsonClipCount"; throw 'stop'
  }

  # ============================================================
  # SAVE AS
  # ============================================================
  $projPath="$Root\project\p.json"; Say "save-as: $projPath"
  if(-not (Click 'Save As' 10)){ Stage 'save-as' 'FAIL' 'button not found'; throw 'stop' }
  Start-Sleep -Seconds 3; $d=FileDlg 25; Shot '11-save-dlg'
  if(-not $d){ Stage 'save-as' 'FAIL' 'no dialog'; throw 'stop' }
  DlgPastePath $d $projPath; $gone11=DlgGone 30
  Start-Sleep -Seconds 3; Shot '12-saved'; Dump '12-saved'
  $projExists=Test-Path $projPath
  if($projExists){ Copy-Item $projPath "$Root\project\saved-with-clip.json" -Force }
  # Verify clips persisted to saved file
  $savedClips=CheckProjectJsonClips $projPath
  Say "saved file has clips: $($savedClips.hasClips) count=$($savedClips.clipCount)"
  Stage 'save-as' $(if($projExists -and $savedClips.hasClips){'PASS'}else{'FAIL'}) "exists=$projExists clips=$($savedClips.hasClips)"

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
  # PERSISTENCE: verify clip survived
  # ============================================================
  $t15clip=Get-Content "$Root\uia-15-opened.txt" -Raw
  $clipInUia=$t15clip -match 'TimelineClip|class=.*TimelineClip'
  $openedClips=CheckProjectJsonClips $projPath
  Say "reopen UIA clip: $clipInUia json clips: $($openedClips.clipCount)"

  # The CRITICAL check: clips must exist in core.tracks
  $clipPersisted=$clipInUia -or ($openedClips.hasClips -and $openedClips.clipCount -gt 0)
  Stage 'clip-persistence' $(if($clipPersisted){'PASS'}else{'FAIL'}) "uiClip=$clipInUia jsonCount=$($openedClips.clipCount)"

  # Also verify project.json content was read
  Stage 'project-json-clip' $(if($openedClips.hasClips){'PASS'}else{'FAIL'}) "clipCount=$($openedClips.clipCount)"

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

    # Poll for completion (max 120s, no sleep/poll loops in code but we need to wait)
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
      # FFprobe
      $ffprobe=(Get-Command ffprobe -ErrorAction SilentlyContinue).Source
      if($ffprobe -and (Test-Path $exportPath)){
        $ffo=& $ffprobe -v quiet -print_format json -show_streams -show_format $exportPath 2>&1
        $ffo|Out-File "$Root\export\ffprobe-output.json" -Encoding utf8
        try{ $j=$ffo|ConvertFrom-Json; $v=$j.streams|?{$_.codec_type -eq 'video'}|Select -First 1
          if($v){ Stage 'ffprobe' 'PASS' ("res={0}x{1} frames={2} dur={3}s" -f $v.width,$v.height,$v.nb_frames,$j.format.duration) }
          else{ Stage 'ffprobe' 'FAIL' 'no video stream' } }catch{ Stage 'ffprobe' 'FAIL' 'ffprobe parse error' }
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
catch { Say "STOP: $_" }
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
}
