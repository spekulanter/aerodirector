# Frame-step keyboard validation for PR #61
# Validates that comma/period keys step exactly ONE authoritative sequence frame.
# This script REQUIRES the native-ui-smoke.ps1 infrastructure and app launch.
# It sends keyboard events via CDP and reads playhead position from DOM.
#
# Usage (after running native-ui-smoke.ps1 to launch app and create timeline):
#   powershell.exe -File scripts/frame-step-validation.ps1 -CdpPort 9361
#
# Evidence: /mnt/c/dev/aerodirector-reviews/frame-step-gui-20261009/

[CmdletBinding()]
param(
    [int]$CdpPort = 9361,
    [string]$EvidenceDir = 'C:\dev\aerodirector-reviews\frame-step-gui-20261009'
)

# --- Simplified CDP connection (reuses patterns from frozen harness) ---

Add-Type -AssemblyName UIAutomationClient

$script:ws = $null
$script:tok = [System.Threading.CancellationToken]::None
$script:cdpMid = 0

function Connect-CDP([int]$Port) {
    # Get WebView target
    $targets = Invoke-RestMethod -Uri "http://localhost:$Port/json/list" -TimeoutSec 5
    $target = $targets | Where-Object { $_.url -match 'tauri.localhost' } | Select-Object -First 1
    if (-not $target) { throw "No Tauri WebView target found" }
    
    # Connect WebSocket
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $connTask = $script:ws.ConnectAsync(
        (New-Object System.Uri($target.webSocketDebuggerUrl)),
        $script:tok
    )
    if (-not $connTask.Wait(10000)) { throw "WebSocket connection timeout" }
    
    Write-Host "CDP connected to $($target.webSocketDebuggerUrl)"
}

function Cdp-Send($obj) {
    $j = $obj | ConvertTo-Json -Compress -Depth 6
    $b = [Text.Encoding]::UTF8.GetBytes($j)
    $s = New-Object ArraySegment[byte](,$b)
    $script:ws.SendAsync($s, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $script:tok).Wait() | Out-Null
}

function Cdp-Recv($wantId) {
    $deadline = [DateTime]::Now.AddSeconds(30)
    while ([DateTime]::Now -lt $deadline) {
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
    throw "cdp timeout waiting for id $wantId"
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
    if ($r.result.exceptionDetails) { throw "js error: $($r.result.exceptionDetails.text)" }
    return $r.result.result.value
}

function Send-KeyboardKey([string]$Key, [string]$Code) {
    # Send keydown + keyup via CDP
    $null = Cdp 'Input.dispatchKeyEvent' @{
        type = 'keyDown'
        key = $Key
        code = $Code
    }
    Start-Sleep -Milliseconds 50
    $null = Cdp 'Input.dispatchKeyEvent' @{
        type = 'keyUp'
        key = $Key
        code = $Code
    }
    Start-Sleep -Milliseconds 100
}

# --- Frame step validation ---

function Get-PlayheadInfo {
    # Returns playhead timecode and frame count
    $txt = Eval "(() => { const el = document.querySelector('.StatusMono'); return el ? el.textContent : ''; })()"
    if (-not $txt) { throw "No .StatusMono element found" }
    
    # Parse "playhead 00:00:01:15" format
    $match = [regex]::Match($txt, 'playhead\s+(\d+):(\d+):(\d+):(\d+)')
    if (-not $match.Success) { throw "Cannot parse playhead from: $txt" }
    
    # Calculate frame count (assuming 30 fps nominal = ceil(30000/1001))
    $h = [int]$match.Groups[1].Value
    $m = [int]$match.Groups[2].Value
    $s = [int]$match.Groups[3].Value
    $f = [int]$match.Groups[4].Value
    $frames = ($h * 3600 + $m * 60 + $s) * 30 + $f
    
    return @{
        Hours = $h
        Minutes = $m
        Seconds = $s
        Frames = $f
        TotalFrames = $frames
        Raw = $txt
    }
}

function Test-FrameSteps {
    param([string]$LogDir)
    
    $logFile = Join-Path $LogDir 'frame-step-validation.log'
    $resultsFile = Join-Path $LogDir 'frame-step-results.json'
    
    $results = @{
        test_date = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
        tests = @()
    }
    
    function Log($msg) {
        $ts = Get-Date -Format 'HH:mm:ss.fff'
        $line = "[$ts] $msg"
        Write-Host $line
        Add-Content -Path $logFile -Value $line
    }
    
    Log "=== Frame Step Validation for PR #61 ==="
    Log "Testing that comma/period keys step exactly ONE authoritative sequence frame"
    Log ""
    
    # Test 1: Forward step (period)
    Log "Test 1: Forward frame step (period key '.')"
    try {
        $before = Get-PlayheadInfo
        Log "  Before: $($before.Raw) = $($before.TotalFrames) frames"
        
        Send-KeyboardKey '.' 'Period'
        
        $after = Get-PlayheadInfo
        Log "  After: $($after.Raw) = $($after.TotalFrames) frames"
        
        $delta = $after.TotalFrames - $before.TotalFrames
        Log "  Delta: $delta frames"
        
        $pass = ($delta -eq 1)
        $results.tests += @{
            name = 'forward_step'
            before = $before
            after = $after
            delta_frames = $delta
            expected = 1
            pass = $pass
        }
        
        if ($pass) {
            Log "  [OK] PASS: Forward step moved exactly 1 frame"
        } else {
            Log "  [FAIL] FAIL: Forward step moved $delta frames, expected 1"
        }
    } catch {
        Log "  [ERROR] ERROR: $_"
        $results.tests += @{ name = 'forward_step'; error = $_.Exception.Message; pass = $false }
    }
    
    Log ""
    
    # Test 2: Backward step (comma)
    Log "Test 2: Backward frame step (comma key ',')"
    try {
        $before = Get-PlayheadInfo
        Log "  Before: $($before.Raw) = $($before.TotalFrames) frames"
        
        Send-KeyboardKey ',' 'Comma'
        
        $after = Get-PlayheadInfo
        Log "  After: $($after.Raw) = $($after.TotalFrames) frames"
        
        $delta = $after.TotalFrames - $before.TotalFrames
        Log "  Delta: $delta frames"
        
        $pass = ($delta -eq -1)
        $results.tests += @{
            name = 'backward_step'
            before = $before
            after = $after
            delta_frames = $delta
            expected = -1
            pass = $pass
        }
        
        if ($pass) {
            Log "  [OK] PASS: Backward step moved exactly -1 frame"
        } else {
            Log "  [FAIL] FAIL: Backward step moved $delta frames, expected -1"
        }
    } catch {
        Log "  [ERROR] ERROR: $_"
        $results.tests += @{ name = 'backward_step'; error = $_.Exception.Message; pass = $false }
    }
    
    Log ""
    
    # Test 3: Start boundary
    Log "Test 3: Start boundary (backward from near frame 0)"
    try {
        # Move to start by stepping back many times
        for ($i = 0; $i -lt 50; $i++) {
            Send-KeyboardKey ',' 'Comma'
        }
        
        $before = Get-PlayheadInfo
        Log "  Position after backward steps: $($before.Raw) = $($before.TotalFrames) frames"
        
        # Try to step backward again
        Send-KeyboardKey ',' 'Comma'
        
        $after = Get-PlayheadInfo
        Log "  After boundary step: $($after.Raw) = $($after.TotalFrames) frames"
        
        $pass = ($after.TotalFrames -eq 0 -or $after.TotalFrames -eq $before.TotalFrames)
        $results.tests += @{
            name = 'start_boundary'
            before = $before
            after = $after
            pass = $pass
            note = 'Should stay at or near frame 0'
        }
        
        if ($pass) {
            Log "  [OK] PASS: Start boundary correctly enforced at $($after.TotalFrames)"
        } else {
            Log "  [FAIL] FAIL: Start boundary moved to $($after.TotalFrames)"
        }
    } catch {
        Log "  [ERROR] ERROR: $_"
        $results.tests += @{ name = 'start_boundary'; error = $_.Exception.Message; pass = $false }
    }
    
    Log ""
    
    # Test 4: Non-step key should not move playhead
    Log "Test 4: Non-step key (should not move playhead)"
    try {
        $before = Get-PlayheadInfo
        Log "  Before: $($before.Raw) = $($before.TotalFrames) frames"
        
        # Send a non-step key (e.g., 'e' for export)
        Send-KeyboardKey 'e' 'KeyE'
        
        $after = Get-PlayheadInfo
        Log "  After: $($after.Raw) = $($after.TotalFrames) frames"
        
        $pass = ($after.TotalFrames -eq $before.TotalFrames)
        $results.tests += @{
            name = 'non_step_key'
            before = $before
            after = $after
            pass = $pass
        }
        
        if ($pass) {
            Log "  [OK] PASS: Non-step key did not move playhead"
        } else {
            Log "  [FAIL] FAIL: Non-step key moved playhead from $($before.TotalFrames) to $($after.TotalFrames)"
        }
    } catch {
        Log "  [ERROR] ERROR: $_"
        $results.tests += @{ name = 'non_step_key'; error = $_.Exception.Message; pass = $false }
    }
    
    # Save results
    $results | ConvertTo-Json -Depth 10 | Out-File -FilePath $resultsFile -Encoding UTF8
    Log ""
    Log "Results saved to: $resultsFile"
    
    # Summary
    $passed = @($results.tests | Where-Object { $_.pass }).Count
    $total = $results.tests.Count
    Log ""
    Log "=== Summary: $passed/$total tests passed ==="
    
    return $results
}

# --- Main ---

function Main {
    Write-Host "Frame-step validation for PR #61"
    Write-Host "CDP port: $CdpPort"
    Write-Host "Evidence: $EvidenceDir"
    Write-Host ""
    
    # Create evidence directory
    New-Item -ItemType Directory -Force -Path $EvidenceDir | Out-Null
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $runDir = Join-Path $EvidenceDir "run-$timestamp"
    New-Item -ItemType Directory -Force -Path $runDir | Out-Null
    
    try {
        # Connect to CDP (assumes app is already running with CDP port)
        Write-Host "Connecting to CDP..."
        Connect-CDP -Port $CdpPort
        Write-Host "[OK] CDP connected"
        
        # Wait for timeline
        Write-Host "Checking for Timeline UI..."
        $hasTimeline = $false
        for ($i = 0; $i -lt 20; $i++) {
            try {
                $hasTimeline = Eval "!!document.querySelector('.Timeline')"
                if ($hasTimeline) { break }
            } catch {}
            Start-Sleep -Seconds 1
        }
        
        if (-not $hasTimeline) {
            Write-Error "Timeline UI not found"
            exit 1
        }
        Write-Host "[OK] Timeline found"
        
        # Check for clips
        $clipCount = Eval "document.querySelectorAll('.TimelineClip').length"
        Write-Host "  Clips: $clipCount"
        
        if ($clipCount -eq 0) {
            Write-Warning "Timeline is empty - frame stepping may not work"
        }
        
        # Run tests
        Write-Host ""
        $results = Test-FrameSteps -LogDir $runDir
        
        # Final summary
        $allPassed = @($results.tests | Where-Object { -not $_.pass }).Count -eq 0
        if ($allPassed) {
            Write-Host ""
            Write-Host "[OK] ALL TESTS PASSED"
            exit 0
        } else {
            Write-Host ""
            Write-Host "[FAIL] SOME TESTS FAILED"
            exit 1
        }
        
    } finally {
        # Disconnect
        if ($script:ws -and $script:ws.State -eq 'Open') {
            $script:ws.CloseAsync(
                [System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure,
                'done',
                $script:tok
            ).Wait()
        }
        Write-Host "CDP disconnected"
    }
}

# Run
Main