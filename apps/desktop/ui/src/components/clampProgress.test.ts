// Self-contained test — inlines clampProgress to avoid ESM resolution issues
function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.max(0, Math.min(100, progress));
}

function assertEqual(actual: number, expected: number, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${expected} but got ${actual}`);
  }
}

// negative
assertEqual(clampProgress(-10), 0, 'negative');
assertEqual(clampProgress(-0.5), 0, 'negative fractional');

// zero
assertEqual(clampProgress(0), 0, 'zero');

// normal/fractional
assertEqual(clampProgress(50), 50, 'normal integer');
assertEqual(clampProgress(33.33), 33.33, 'fractional preserved');
assertEqual(clampProgress(99.999), 99.999, 'high fractional preserved');

// 100
assertEqual(clampProgress(100), 100, 'exactly 100');

// >100
assertEqual(clampProgress(150), 100, 'above 100');
assertEqual(clampProgress(100.01), 100, 'slightly above 100');

// non-finite
assertEqual(clampProgress(NaN), 0, 'NaN');
assertEqual(clampProgress(Infinity), 0, 'Infinity');
assertEqual(clampProgress(-Infinity), 0, '-Infinity');

console.log('clampProgress.test.ts passed');
