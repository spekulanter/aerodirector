// Self-asserting tests for estimateExportFileSize.
// Run with: node --experimental-strip-types exportSizeEstimate.test.ts
import { estimateExportFileSize } from './exportSizeEstimate.ts';

let passed = 0;
let failed = 0;

function assertEq<T>(actual: T, expected: T, label: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    console.log(`✓ ${label}`);
  } else {
    failed++;
    console.error(`✗ ${label}\n  expected: ${e}\n  actual:   ${a}`);
  }
}

function assertNotNull<T>(value: T | null, label: string): asserts value is T {
  if (value === null) {
    failed++;
    console.error(`✗ ${label}\n  expected non-null, got null`);
  } else {
    passed++;
    console.log(`✓ ${label}`);
  }
}

function assertNull(value: unknown, label: string): void {
  if (value === null) {
    passed++;
    console.log(`✓ ${label}`);
  } else {
    failed++;
    console.error(`✗ ${label}\n  expected null, got ${JSON.stringify(value)}`);
  }
}

// Invalid duration guards
console.log('\n--- Invalid duration guards ---');
assertNull(estimateExportFileSize('Export1080p', 'Balanced', 0, false), 'zero duration returns null');
assertNull(estimateExportFileSize('Export1080p', 'Balanced', -5, false), 'negative duration returns null');
assertNull(estimateExportFileSize('Export1080p', 'Balanced', NaN, false), 'NaN duration returns null');
assertNull(estimateExportFileSize('Export1080p', 'Balanced', Infinity, false), 'Infinity duration returns null');

// 1080p Balanced, 60 seconds, no audio
// Expected: 16 Mbps × 1.0 × 60s / 8 = 120 MB (decimal)
console.log('\n--- 1080p Balanced 60s no audio ---');
const size1 = estimateExportFileSize('Export1080p', 'Balanced', 60, false);
assertNotNull(size1, 'returns non-null for valid inputs');
if (size1 !== null) {
  const expectedMB = 120;
  const actualMB = size1 / 1_000_000; // decimal MB
  assertEq(Math.round(actualMB), expectedMB, `size ≈ ${expectedMB} MB (got ${actualMB.toFixed(1)} MB)`);
}

// 1080p SmallerFile, 60 seconds, no audio
// Expected: 16 Mbps × 0.5 × 60s / 8 = 60 MB (decimal)
console.log('\n--- 1080p SmallerFile 60s no audio ---');
const size2 = estimateExportFileSize('Export1080p', 'SmallerFile', 60, false);
assertNotNull(size2, 'returns non-null for valid inputs');
if (size2 !== null) {
  const expectedMB = 60;
  const actualMB = size2 / 1_000_000; // decimal MB
  assertEq(Math.round(actualMB), expectedMB, `size ≈ ${expectedMB} MB (got ${actualMB.toFixed(1)} MB)`);
}

// 1080p HigherQuality, 60 seconds, no audio
// Expected: 16 Mbps × 1.5 × 60s / 8 = 180 MB (decimal)
console.log('\n--- 1080p HigherQuality 60s no audio ---');
const size3 = estimateExportFileSize('Export1080p', 'HigherQuality', 60, false);
assertNotNull(size3, 'returns non-null for valid inputs');
if (size3 !== null) {
  const expectedMB = 180;
  const actualMB = size3 / 1_000_000; // decimal MB
  assertEq(Math.round(actualMB), expectedMB, `size ≈ ${expectedMB} MB (got ${actualMB.toFixed(1)} MB)`);
}

// 4K Balanced, 60 seconds, no audio
// Expected: 60 Mbps × 1.0 × 60s / 8 = 450 MB (decimal)
console.log('\n--- 4K Balanced 60s no audio ---');
const size4 = estimateExportFileSize('Export4K30', 'Balanced', 60, false);
assertNotNull(size4, 'returns non-null for valid inputs');
if (size4 !== null) {
  const expectedMB = 450;
  const actualMB = size4 / 1_000_000; // decimal MB
  assertEq(Math.round(actualMB), expectedMB, `size ≈ ${expectedMB} MB (got ${actualMB.toFixed(1)} MB)`);
}

// 1080p Balanced, 60 seconds, with audio
// Expected: (16 Mbps × 1.0 + 192 kbps) × 60s / 8 ≈ 121.4 MB (decimal)
console.log('\n--- 1080p Balanced 60s with audio ---');
const size5 = estimateExportFileSize('Export1080p', 'Balanced', 60, true);
assertNotNull(size5, 'returns non-null for valid inputs');
if (size5 !== null) {
  const expectedMB = 121.4;
  const actualMB = size5 / 1_000_000; // decimal MB
  assertEq(Math.round(actualMB * 10) / 10, expectedMB, `size ≈ ${expectedMB} MB (got ${actualMB.toFixed(1)} MB)`);
}

// Short duration (1 second)
console.log('\n--- Short duration (1s) ---');
const size6 = estimateExportFileSize('Export1080p', 'Balanced', 1, false);
assertNotNull(size6, 'returns non-null for 1 second');
if (size6 !== null) {
  const expectedBytes = 2_000_000; // 16 Mbps / 8 = 2 MB/s
  assertEq(size6, expectedBytes, `1s size = ${expectedBytes} bytes (got ${size6})`);
}

// Summary
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
