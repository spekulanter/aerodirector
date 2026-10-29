// Live WMI integration test for Select-Own-Cleanup (PR #122 follow-up).
// Validates the contract between Get-CimInstance Win32_Process and
// Select-Own-Cleanup using real Windows processes, not synthetic objects.
//
// Run with:  node --test scripts/b66/cleanup-ownership-wmi.test.mjs
//
// Skips automatically when powershell.exe or WMI is unavailable.
// ASCII-only for PowerShell 5.1 compatibility.

import test from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// --- Extract Select-Own-Cleanup from .ps1 source (same convention as existing test) ---
const ps1Source = readFileSync('scripts/native-ui-b66-busy.ps1', 'utf8');
const cleanupFuncLines = [];
let inFunc = false;
for (const line of ps1Source.split('\n')) {
    if (line.startsWith('function Select-Own-Cleanup {')) inFunc = true;
    if (inFunc) cleanupFuncLines.push(line);
    if (inFunc && line === '}') { break; }
}
const funcBody = cleanupFuncLines.join('\n');

// --- Environment pre-flight: powershell.exe reachable? ---
// Pipe through stdin to avoid bash expanding $variables before PS sees them.
let psAvailable = false;
try {
    execSync('powershell.exe -NoProfile -NonInteractive -Command -', {
        input: 'Write-Output ok',
        timeout: 10000,
        stdio: ['pipe', 'pipe', 'pipe']
    });
    psAvailable = true;
} catch {}

// --- Environment pre-flight: WMI Win32_Process accessible? ---
let wmiAvailable = false;
if (psAvailable) {
    try {
        const out = execSync('powershell.exe -NoProfile -NonInteractive -Command -', {
            input: 'Get-CimInstance Win32_Process -Filter "ProcessId=$PID" | Select-Object -First 1 | ConvertTo-Json -Compress',
            timeout: 15000,
            stdio: ['pipe', 'pipe', 'pipe']
        }).toString();
        wmiAvailable = out.trim().length > 2;
    } catch {}
}

// --- Test helper: pipe PS script through stdin, parse JSON from stdout ---
function runPsTest(testPs) {
    const script = `
${funcBody}

${testPs}
`;
    const raw = execSync('powershell.exe -NoProfile -NonInteractive -Command -', {
        input: script,
        timeout: 30000,
        stdio: ['pipe', 'pipe', 'pipe']
    }).toString();
    try {
        return JSON.parse(raw);
    } catch (e) {
        throw new Error('Failed to parse JSON from PowerShell:\n' + raw);
    }
}

// --- Test 1: WMI property contract (G1-G3) ---
// Proves that Get-CimInstance Win32_Process returns objects whose
// CreationDate is a real [datetime], whose ParentProcessId matches
// the actual parent, and whose CreationDate is >= a timestamp taken
// before the child was launched (no kernel-clock skew).
test('live WMI: child process satisfies creation-time + parent-chain contract', (t) => {
    if (!psAvailable || !wmiAvailable) {
        t.skip('Windows PowerShell 5.1 or WMI Win32_Process not available');
        return;
    }
    const res = runPsTest(`
        $childPid = 0
        $rootPid = $PID
        $rootStart = Get-Date
        try {
            $child = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-NonInteractive','-Command','Start-Sleep 120' -PassThru
            $childPid = $child.Id
            Start-Sleep -Seconds 2
            $wmiObj = @(Get-CimInstance Win32_Process -Filter "ProcessId=$childPid")[0]
            if (-not $wmiObj) {
                @{ error = 'WMI returned no result for child PID'; pid = 0 } | ConvertTo-Json
                return
            }
            @{
                pid = [int]$wmiObj.ProcessId
                ppid = [int]$wmiObj.ParentProcessId
                creation_is_datetime = ($wmiObj.CreationDate -is [datetime])
                creation_after_root = ($wmiObj.CreationDate -ge $rootStart)
                parent_is_root = ([int]$wmiObj.ParentProcessId -eq [int]$rootPid)
                pid_matches = ([int]$wmiObj.ProcessId -eq [int]$childPid)
            } | ConvertTo-Json
        } finally {
            if ($childPid -gt 0) {
                Stop-Process -Id $childPid -Force -ErrorAction SilentlyContinue
            }
        }
    `);
    if (res.error) {
        assert.fail('WMI query returned no result: ' + res.error);
    }
    assert.strictEqual(res.pid > 0, true, 'child PID must be positive');
    assert.strictEqual(res.creation_is_datetime, true, 'G1: CreationDate must be [datetime] from Get-CimInstance');
    assert.strictEqual(res.creation_after_root, true, 'G2: CreationDate must be >= rootStart (no kernel-clock skew)');
    assert.strictEqual(res.parent_is_root, true, 'G3: ParentProcessId must equal the PowerShell root PID');
    assert.strictEqual(res.pid_matches, true, 'ProcessId must equal the captured child PID');
});

// --- Test 2: End-to-end Select-Own-Cleanup with real WMI objects (G4) ---
// Launches a real child whose command line carries a unique CDP port
// marker, feeds the real WMI object into Select-Own-Cleanup, and
// asserts the child is classified as owned (mine), not foreign.
test('live WMI: Select-Own-Cleanup classifies real child as owned end-to-end', (t) => {
    if (!psAvailable || !wmiAvailable) {
        t.skip('Windows PowerShell 5.1 or WMI Win32_Process not available');
        return;
    }
    const testPort = '19876';
    const res = runPsTest(`
        $childPid = 0
        $rootPid = $PID
        $rootStart = Get-Date
        try {
            $child = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-NonInteractive','-Command','Write-Host remote-debugging-port=${testPort}; Start-Sleep 120' -PassThru
            $childPid = $child.Id
            Start-Sleep -Seconds 3
            $candidates = @(Get-CimInstance Win32_Process -Filter "ProcessId=$childPid")
            if ($candidates.Count -eq 0) {
                @{ error = 'WMI returned no candidates for child PID'; mine_count = 0 } | ConvertTo-Json
                return
            }
            $c = $candidates[0]
            $res = Select-Own-Cleanup -Candidates $candidates -RootId $rootPid -RootStart $rootStart -CdpPort '${testPort}'
            @{
                mine_count = @($res.mine).Count
                foreign_count = @($res.foreign).Count
                mine_pid = if (@($res.mine).Count -gt 0) { [int]@($res.mine)[0].ProcessId } else { -1 }
                candidate_cmdline = [string]$c.CommandLine
            } | ConvertTo-Json
        } finally {
            if ($childPid -gt 0) {
                Stop-Process -Id $childPid -Force -ErrorAction SilentlyContinue
            }
        }
    `);
    if (res.error) {
        assert.fail('WMI query returned no candidates: ' + res.error);
    }
    assert.strictEqual(res.mine_count, 1, 'exactly one process must be classified as mine (owned)');
    assert.strictEqual(res.foreign_count, 0, 'no processes should be classified as foreign');
    assert.strictEqual(res.mine_pid > 0, true, 'mine PID must be positive');
    assert.ok(
        (res.candidate_cmdline || '').includes('remote-debugging-port=' + testPort),
        'G4: real WMI CommandLine must contain the CDP marker string'
    );
});
