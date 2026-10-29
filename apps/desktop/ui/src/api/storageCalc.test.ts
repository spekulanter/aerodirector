import {
  megabitsToBytes,
  storageForBitrate,
  recordingTime,
  transferTime,
  formatBytes,
  formatDuration,
  parseDuration,
  BITRATE_PRESETS,
} from './storageCalc.ts';

let pass = 0;
let fail = 0;

function assert(condition: boolean, label: string) {
  if (condition) { pass++; } else { fail++; console.error(`FAIL: ${label}`); }
}

function approx(actual: number, expected: number, label: string, tolerance = 0.01) {
  const ok = Math.abs(actual - expected) < Math.max(tolerance, Math.abs(expected) * 0.001);
  assert(ok, `${label} — expected ~${expected}, got ${actual}`);
}

// BITRATE_PRESETS
assert(BITRATE_PRESETS.length >= 6, 'at least 6 presets');
for (const p of BITRATE_PRESETS) {
  assert(p.Mbps > 0, `preset ${p.label} has positive bitrate`);
}

// megabitsToBytes
approx(megabitsToBytes(1), 125000, '1 Mbps = 125000 bytes/s');
approx(megabitsToBytes(8), 1000000, '8 Mbps = 1 MB/s');
approx(megabitsToBytes(0), 0, '0 Mbps = 0 bytes/s');
approx(megabitsToBytes(-1), 0, 'negative Mbps clamped to 0');
approx(megabitsToBytes(Number.NaN), 0, 'NaN Mbps = 0');
approx(megabitsToBytes(Number.POSITIVE_INFINITY), 0, 'Infinity Mbps = 0');

// storageForBitrate
approx(storageForBitrate(10, 60), 75000000, '10 Mbps × 60s = 75 MB');
approx(storageForBitrate(10, 3600), 4.5e9, '10 Mbps × 1h = 4.5 GB');
approx(storageForBitrate(0, 3600), 0, '0 Mbps = 0 storage');
approx(storageForBitrate(10, 0), 0, '0 seconds = 0 storage');
approx(storageForBitrate(-5, 60), 0, 'negative bitrate = 0');
approx(storageForBitrate(10, -60), 0, 'negative duration = 0');
approx(storageForBitrate(Number.NaN, 60), 0, 'NaN bitrate = 0');

// recordingTime
approx(recordingTime(10, 75000000), 60, '75 MB at 10 Mbps = 60s');
approx(recordingTime(10, 4.5e9), 3600, '4.5 GB at 10 Mbps = 1h');
approx(recordingTime(0, 1000), 0, 'zero bitrate = 0 time');
approx(recordingTime(-1, 1000), 0, 'negative bitrate = 0 time');
approx(recordingTime(10, 0), 0, 'zero bytes = 0 time');
approx(recordingTime(10, -100), 0, 'negative bytes = 0 time');
approx(recordingTime(Number.NaN, 1000), 0, 'NaN bitrate = 0 time');

// transferTime
approx(transferTime(125000, 1), 1, '125 KB at 1 Mbps = 1s');
approx(transferTime(1000000, 8), 1, '1 MB at 8 Mbps = 1s');
approx(transferTime(0, 100), 0, 'zero bytes = 0s');
approx(transferTime(1000, 0), 0, 'zero bandwidth = 0s');
approx(transferTime(1000, -1), 0, 'negative bandwidth = 0s');
approx(transferTime(-100, 10), 0, 'negative bytes = 0s');

// formatBytes (decimal/SI: kB=1e3, MB=1e6, GB=1e9, TB=1e12)
assert(formatBytes(0) === '0 B', `formatBytes(0) = "0 B", got "${formatBytes(0)}"`);
assert(formatBytes(500) === '500 B', `formatBytes(500) = "500 B", got "${formatBytes(500)}"`);
assert(formatBytes(999) === '999 B', `formatBytes(999) = "999 B", got "${formatBytes(999)}"`);
assert(formatBytes(1000) === '1.00 kB', `formatBytes(1000) = "1.00 kB", got "${formatBytes(1000)}"`);
assert(formatBytes(999999) === '1000 kB', `formatBytes(999999) = "1000 kB", got "${formatBytes(999999)}"`);
assert(formatBytes(1000000) === '1.00 MB', `formatBytes(1e6) = "1.00 MB", got "${formatBytes(1000000)}"`);
assert(formatBytes(1000001) === '1.00 MB', `formatBytes(1000001) = "1.00 MB", got "${formatBytes(1000001)}"`);
assert(formatBytes(1500000) === '1.50 MB', `formatBytes(1.5e6) = "1.50 MB", got "${formatBytes(1500000)}"`);
assert(formatBytes(1000000000) === '1.00 GB', `formatBytes(1e9) = "1.00 GB", got "${formatBytes(1000000000)}"`);
assert(formatBytes(1000000000000) === '1.00 TB', `formatBytes(1e12) = "1.00 TB", got "${formatBytes(1000000000000)}"`);
assert(formatBytes(-1) === '0 B', 'negative bytes → "0 B"');
assert(formatBytes(Number.NaN) === '0 B', 'NaN → "0 B"');
assert(formatBytes(Number.POSITIVE_INFINITY) === '0 B', 'Infinity → "0 B"');

// formatDuration
assert(formatDuration(0) === '0s', `formatDuration(0) = "0s", got "${formatDuration(0)}"`);
assert(formatDuration(0.5) === '500ms', `formatDuration(0.5) = "500ms", got "${formatDuration(0.5)}"`);
assert(formatDuration(30) === '30.0s', `formatDuration(30) = "30.0s", got "${formatDuration(30)}"`);
assert(formatDuration(60) === '1m 00s', `formatDuration(60) = "1m 00s", got "${formatDuration(60)}"`);
assert(formatDuration(90) === '1m 30s', `formatDuration(90) = "1m 30s", got "${formatDuration(90)}"`);
assert(formatDuration(3600) === '1h 00m', `formatDuration(3600) = "1h 00m", got "${formatDuration(3600)}"`);
assert(formatDuration(3661) === '1h 01m', `formatDuration(3661) = "1h 01m", got "${formatDuration(3661)}"`);
assert(formatDuration(-5) === '0s', 'negative → "0s"');
assert(formatDuration(Number.NaN) === '0s', 'NaN → "0s"');

// parseDuration
approx(parseDuration('30') ?? -1, 30, 'parse "30" = 30s');
approx(parseDuration('30s') ?? -1, 30, 'parse "30s" = 30s');
approx(parseDuration('5m') ?? -1, 300, 'parse "5m" = 300s');
approx(parseDuration('2h') ?? -1, 7200, 'parse "2h" = 7200s');
approx(parseDuration('1:30') ?? -1, 90, 'parse "1:30" = 90s');
approx(parseDuration('1:00:00') ?? -1, 3600, 'parse "1:00:00" = 3600s');
approx(parseDuration('1:30:00') ?? -1, 5400, 'parse "1:30:00" = 5400s');
approx(parseDuration('  60  ') ?? -1, 60, 'parse "  60  " trimmed = 60s');
assert(parseDuration('') === null, 'empty string → null');
assert(parseDuration('abc') === null, '"abc" → null');
assert(parseDuration('1:60') === null, '"1:60" seconds overflow → null');
assert(parseDuration('1:00:60') === null, '"1:00:60" seconds overflow → null');
assert(parseDuration('1:60:00') === null, '"1:60:00" minutes overflow → null');

// roundtrip: storageForBitrate → recordingTime
for (const [mbps, secs] of [[10, 60], [45, 3600], [880, 120], [1, 86400]] as [number, number][]) {
  const bytes = storageForBitrate(mbps, secs);
  const recovered = recordingTime(mbps, bytes);
  approx(recovered, secs, `roundtrip ${mbps}Mbps × ${secs}s`, 0.001);
}

console.log(`\nResults: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
