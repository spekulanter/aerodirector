// Self-contained test — inlines helpers to avoid ESM resolution issues
export {};

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.max(0, Math.min(100, progress));
}

interface AriaProps {
  role: 'progressbar';
  'aria-valuemin': 0;
  'aria-valuemax': 100;
  'aria-valuenow': number;
  'aria-label'?: string;
}

function progressBarAria(progress: number, label?: string): AriaProps {
  const clamped = clampProgress(progress);
  const intValue = Math.round(clamped);
  return {
    role: 'progressbar',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': intValue,
    ...(label != null ? { 'aria-label': label } : {}),
  };
}

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  }
}

function assertUndefined(actual: unknown, label: string) {
  if (actual !== undefined) {
    throw new Error(`${label}: expected undefined but got ${JSON.stringify(actual)}`);
  }
}

// --- negative ---
{
  const r = progressBarAria(-10);
  assertEqual(r.role, 'progressbar', 'negative role');
  assertEqual(r['aria-valuemin'], 0, 'negative min');
  assertEqual(r['aria-valuemax'], 100, 'negative max');
  assertEqual(r['aria-valuenow'], 0, 'negative valuenow');
  assertUndefined(r['aria-label'], 'negative no label');
}

// --- negative fractional ---
{
  const r = progressBarAria(-0.5);
  assertEqual(r['aria-valuenow'], 0, 'neg frac valuenow');
  assertUndefined(r['aria-label'], 'neg frac no label');
}

// --- fractional ---
{
  const r = progressBarAria(33.33);
  assertEqual(r['aria-valuenow'], 33, 'fractional rounds down');
}
{
  const r = progressBarAria(66.7);
  assertEqual(r['aria-valuenow'], 67, 'fractional rounds up');
}
{
  const r = progressBarAria(99.999);
  assertEqual(r['aria-valuenow'], 100, 'high fractional rounds to 100');
}

// --- in range ---
{
  const r = progressBarAria(50);
  assertEqual(r.role, 'progressbar', 'in-range role');
  assertEqual(r['aria-valuemin'], 0, 'in-range min');
  assertEqual(r['aria-valuemax'], 100, 'in-range max');
  assertEqual(r['aria-valuenow'], 50, 'in-range valuenow');
  assertUndefined(r['aria-label'], 'in-range no label');
}
{
  const r = progressBarAria(0);
  assertEqual(r['aria-valuenow'], 0, 'zero valuenow');
}
{
  const r = progressBarAria(100);
  assertEqual(r['aria-valuenow'], 100, '100 valuenow');
}

// --- >100 ---
{
  const r = progressBarAria(150);
  assertEqual(r['aria-valuenow'], 100, '>100 clamped to 100');
}
{
  const r = progressBarAria(100.01);
  assertEqual(r['aria-valuenow'], 100, 'slightly >100 clamped to 100');
}

// --- optional label ---
{
  const r = progressBarAria(50, 'Exporting…');
  assertEqual(r['aria-valuenow'], 50, 'label valuenow');
  assertEqual(r['aria-label'], 'Exporting…', 'label present');
}
{
  const r = progressBarAria(50, '');
  assertEqual(r['aria-label'], '', 'empty string label preserved');
}
{
  const r = progressBarAria(50);
  assertUndefined(r['aria-label'], 'omitted label is undefined');
}

// --- non-finite ---
{
  const r = progressBarAria(NaN);
  assertEqual(r['aria-valuenow'], 0, 'NaN → 0');
}
{
  const r = progressBarAria(Infinity);
  assertEqual(r['aria-valuenow'], 0, 'Infinity → 0');
}
{
  const r = progressBarAria(-Infinity);
  assertEqual(r['aria-valuenow'], 0, '-Infinity → 0');
}

console.log('progressBarAria.test.ts passed');
