import test from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ps1Source = readFileSync('scripts/native-ui-b66-busy.ps1', 'utf8');
const cleanupFuncLines = [];
let inFunc = false;
for (const line of ps1Source.split('\n')) {
    if (line.startsWith('function Select-Own-Cleanup {')) inFunc = true;
    if (inFunc) cleanupFuncLines.push(line);
    if (inFunc && line === '}') { break; }
}
const funcBody = cleanupFuncLines.join('\n');

function runPsTest(testPs) {
    const script = `
${funcBody}

${testPs}
`;
    const res = execSync('powershell.exe -NoProfile -NonInteractive -Command -', { input: script }).toString();
    try {
        return JSON.parse(res);
    } catch (e) {
        throw new Error('Failed to parse JSON from PS:\\n' + res);
    }
}

test('missing root returns empty', () => {
    const res = runPsTest(`
        $res = Select-Own-Cleanup -Candidates @() -RootId 0 -RootStart ([datetime]::MinValue) -CdpPort "1234"
        @{ mine = @($res.mine).Count; foreign = @($res.foreign).Count } | ConvertTo-Json
    `);
    assert.strictEqual(res.mine, 0);
    assert.strictEqual(res.foreign, 0);
});

test('failed preflight/no launch returns empty', () => {
    const res = runPsTest(`
        $res = Select-Own-Cleanup -Candidates @() -RootId -1 -RootStart ([datetime]::MinValue) -CdpPort "1234"
        @{ mine = @($res.mine).Count; foreign = @($res.foreign).Count } | ConvertTo-Json
    `);
    assert.strictEqual(res.mine, 0);
    assert.strictEqual(res.foreign, 0);
});

test('own descendant is selected', () => {
    const res = runPsTest(`
        $t0 = Get-Date
        $c1 = @{ ProcessId = 100; ParentProcessId = 10; CreationDate = $t0.AddSeconds(1); CommandLine = "--remote-debugging-port=1234" }
        $c2 = @{ ProcessId = 101; ParentProcessId = 100; CreationDate = $t0.AddSeconds(2); CommandLine = "--remote-debugging-port=1234" }
        $res = Select-Own-Cleanup -Candidates @(
            [pscustomobject]$c1,
            [pscustomobject]$c2
        ) -RootId 10 -RootStart $t0 -CdpPort "1234"
        @{ mine = @(@($res.mine).ProcessId); foreign = @(@($res.foreign).ProcessId) } | ConvertTo-Json -Compress
    `);
    assert.deepStrictEqual((res.mine || []).filter(Boolean), [100, 101]);
    assert.deepStrictEqual((res.foreign || []).filter(Boolean), []);
});

test('foreign same-port process is categorized as foreign', () => {
    const res = runPsTest(`
        $t0 = Get-Date
        $c1 = @{ ProcessId = 100; ParentProcessId = 10; CreationDate = $t0.AddSeconds(1); CommandLine = "--remote-debugging-port=1234" }
        $c2 = @{ ProcessId = 200; ParentProcessId = 20; CreationDate = $t0.AddSeconds(1); CommandLine = "--remote-debugging-port=1234" }
        $res = Select-Own-Cleanup -Candidates @(
            [pscustomobject]$c1,
            [pscustomobject]$c2
        ) -RootId 10 -RootStart $t0 -CdpPort "1234"
        @{ mine = @(@($res.mine).ProcessId); foreign = @(@($res.foreign).ProcessId) } | ConvertTo-Json -Compress
    `);
    assert.deepStrictEqual((res.mine || []).filter(Boolean), [100]);
    assert.deepStrictEqual((res.foreign || []).filter(Boolean), [200]);
});

test('reused PID is not claimed (creation time safeguard)', () => {
    const res = runPsTest(`
        $t0 = Get-Date
        # c1 has the same PID as an owned process would, and same parent, but was created BEFORE the root!
        $c1 = @{ ProcessId = 100; ParentProcessId = 10; CreationDate = $t0.AddSeconds(-10); CommandLine = "--remote-debugging-port=1234" }
        $res = Select-Own-Cleanup -Candidates @(
            [pscustomobject]$c1
        ) -RootId 10 -RootStart $t0 -CdpPort "1234"
        @{ mine = @(@($res.mine).ProcessId); foreign = @(@($res.foreign).ProcessId) } | ConvertTo-Json -Compress
    `);
    assert.deepStrictEqual((res.mine || []).filter(Boolean), []);
    assert.deepStrictEqual((res.foreign || []).filter(Boolean), [100]);
});
