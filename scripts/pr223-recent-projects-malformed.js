#!/usr/bin/env node
// PR #223 regression test — exercises the exact same algorithm as the
// criterion 4 recentProjects parsing in native-ui-smoke.ps1 (lines 2540-2568).
// Verifies that malformed/unparseable entries are skipped individually
// while the exact-match requirement for the saved project path is preserved.

const path = require('path');

// Simulate PowerShell's [System.IO.Path]::GetFullPath() strict validation.
// Throws on invalid Windows path characters that Node's path.resolve accepts.
function normalizePathStrict(p) {
  // PowerShell's GetFullPath throws on these invalid Windows path characters.
  if (/[<>"|?*\x00-\x1f]/.test(p)) {
    throw new Error('Path contains invalid characters');
  }
  return path.resolve(p);
}

// Exact replica of the PowerShell algorithm from native-ui-smoke.ps1 criterion 4.
// Returns { matchingIndex, matchingPath, malformedCount, error }.
function findRecentProjectMatch(recentProjectsRaw, projectPath) {
  if (!recentProjectsRaw) {
    return { matchingIndex: -1, matchingPath: null, malformedCount: 0, error: null };
  }

  let recentProjectsList;
  try {
    recentProjectsList = JSON.parse(recentProjectsRaw);
  } catch (e) {
    return { matchingIndex: -1, matchingPath: null, malformedCount: 0, error: 'JSON parse failed: ' + e.message };
  }

  if (!Array.isArray(recentProjectsList)) {
    recentProjectsList = [recentProjectsList];
  }

  const normalizedProjectPath = normalizePathStrict(projectPath).toLowerCase();
  let matchingIndex = -1;
  let matchingPath = null;
  let malformedCount = 0;

  for (let i = 0; i < recentProjectsList.length; i++) {
    const entryPath = recentProjectsList[i].path;
    if (entryPath) {
      try {
        // Simulate [System.IO.Path]::GetFullPath() — throws on invalid chars/paths.
        const normalizedEntryPath = normalizePathStrict(entryPath).toLowerCase();
        if (normalizedEntryPath === normalizedProjectPath) {
          matchingIndex = i;
          matchingPath = entryPath;
          break;
        }
      } catch (e) {
        // Malformed entry — skip individually, continue loop.
        malformedCount++;
      }
    }
  }

  return { matchingIndex, matchingPath, malformedCount, error: null };
}

// Test harness
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL: ${name} — ${e.message}`);
    failed++;
  }
}

function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// Case 1: All valid entries, exact match found → PASS
test('Case 1: all valid entries, exact match found', () => {
  const raw = JSON.stringify([
    { path: 'C:\\Projects\\old.adproj' },
    { path: 'C:\\Projects\\target.adproj' },
    { path: 'C:\\Projects\\another.adproj' }
  ]);
  const result = findRecentProjectMatch(raw, 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, 1, 'matchingIndex');
  assertEqual(result.matchingPath, 'C:\\Projects\\target.adproj', 'matchingPath');
  assertEqual(result.malformedCount, 0, 'malformedCount');
  assertEqual(result.error, null, 'error');
});

// Case 2: One malformed entry + valid entries with exact match → PASS (malformed skipped)
test('Case 2: one malformed entry, valid match still found', () => {
  const raw = JSON.stringify([
    { path: 'C:\\Projects\\old.adproj' },
    { path: 'C:\\Projects\\?INVALID?.adproj' },
    { path: 'C:\\Projects\\target.adproj' }
  ]);
  const result = findRecentProjectMatch(raw, 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, 2, 'matchingIndex');
  assertEqual(result.matchingPath, 'C:\\Projects\\target.adproj', 'matchingPath');
  assertEqual(result.malformedCount, 1, 'malformedCount (?INVALID? contains invalid chars)');
  assertEqual(result.error, null, 'error');
});

// Case 3: Required entry absent → FAIL (matchingIndex = -1)
test('Case 3: required entry absent, no match', () => {
  const raw = JSON.stringify([
    { path: 'C:\\Projects\\old.adproj' },
    { path: 'C:\\Projects\\another.adproj' }
  ]);
  const result = findRecentProjectMatch(raw, 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, -1, 'matchingIndex');
  assertEqual(result.matchingPath, null, 'matchingPath');
  assertEqual(result.malformedCount, 0, 'malformedCount');
  assertEqual(result.error, null, 'error');
});

// Case 4: Empty localStorage → FAIL (matchingIndex = -1)
test('Case 4: empty/null localStorage, no match', () => {
  const result = findRecentProjectMatch(null, 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, -1, 'matchingIndex');
  assertEqual(result.matchingPath, null, 'matchingPath');
  assertEqual(result.malformedCount, 0, 'malformedCount');
  assertEqual(result.error, null, 'error');
});

// Case 5: Invalid JSON → error, no match
test('Case 5: invalid JSON, parse error', () => {
  const result = findRecentProjectMatch('{invalid json}', 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, -1, 'matchingIndex');
  assertEqual(result.matchingPath, null, 'matchingPath');
  if (!result.error || !result.error.includes('JSON parse failed')) {
    throw new Error('expected JSON parse error');
  }
});

// Case 6: Multiple malformed entries, no valid match → FAIL
test('Case 6: all entries have no path field, no match', () => {
  const raw = JSON.stringify([
    { name: 'no-path-field' },
    { name: 'also-no-path' }
  ]);
  const result = findRecentProjectMatch(raw, 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, -1, 'matchingIndex');
  assertEqual(result.matchingPath, null, 'matchingPath');
  assertEqual(result.malformedCount, 0, 'malformedCount (entries without path field are skipped, not malformed)');
  assertEqual(result.error, null, 'error');
});

// Case 7: Case-insensitive match (Windows behavior)
test('Case 7: case-insensitive path match', () => {
  const raw = JSON.stringify([
    { path: 'C:\\PROJECTS\\TARGET.ADPROJ' }
  ]);
  const result = findRecentProjectMatch(raw, 'c:\\projects\\target.adproj');
  assertEqual(result.matchingIndex, 0, 'matchingIndex');
  assertEqual(result.matchingPath, 'C:\\PROJECTS\\TARGET.ADPROJ', 'matchingPath');
  assertEqual(result.malformedCount, 0, 'malformedCount');
});

// Case 8: Malformed entry before valid match — loop continues
test('Case 8: malformed entry at index 0, valid match at index 1', () => {
  const raw = JSON.stringify([
    { path: '' },
    { path: 'C:\\Projects\\target.adproj' }
  ]);
  const result = findRecentProjectMatch(raw, 'C:\\Projects\\target.adproj');
  assertEqual(result.matchingIndex, 1, 'matchingIndex');
  assertEqual(result.matchingPath, 'C:\\Projects\\target.adproj', 'matchingPath');
  assertEqual(result.malformedCount, 0, 'malformedCount (empty path is falsy, skipped by if check)');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
