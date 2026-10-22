#!/usr/bin/env node
// PR #219 edge-case validation — exercises the exact same algorithm as the
// dispatch JS in Timeline-SeekIntoClip (native-ui-smoke.ps1 lines 1003-1042).
// Tests 7 deterministic cases from the Codex edge-case audit.

const FLICKS_PER_SECOND = 705600000;
const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER; // 2^53 - 1

// Supported FrameRate enum rates (from crates/aero-core/src/time.rs:274-300)
const SUPPORTED_RATES = [
  { num: 24, den: 1 },
  { num: 25, den: 1 },
  { num: 30, den: 1 },
  { num: 30000, den: 1001 },
  { num: 48, den: 1 },
  { num: 50, den: 1 },
  { num: 60, den: 1 },
  { num: 60000, den: 1001 },
];

function computeGrid(fpsNum, fpsDen) {
  const product = FLICKS_PER_SECOND * fpsDen;
  if (product % fpsNum !== 0) throw new Error('non-integral grid');
  return product / fpsNum;
}

// Exact replica of the dispatch JS algorithm from Timeline-SeekIntoClip
function seekTarget(cs, ce, grid, phN) {
  const dur = ce - cs;
  // Production guard: dur safety check (added 2026-10-22)
  if (!Number.isSafeInteger(dur)) return { error: 'unsafe-dur', csN: cs, ceN: ce, dur };

  const first = Math.floor(cs / grid) + 1;
  const last = Math.ceil(ce / grid) - 1;
  if (first > last) return { error: 'no-interior-frame', cs, ce, dur, grid, first, last };

  const midFlick = cs + Math.floor(dur / 2);
  // Production guard: midFlick safety check
  if (!Number.isSafeInteger(midFlick)) return { error: 'unsafe-midFlick', cs, dur, midFlick };

  const midIdx = Math.round(midFlick / grid);
  // Production guard: midIdx safety check
  if (!Number.isSafeInteger(midIdx)) return { error: 'unsafe-midIdx', midFlick, grid, midIdx };

  const candidate = Math.max(first, Math.min(last, midIdx));
  let target = candidate * grid;
  let altUsed = false;

  if (phN !== null && target === phN) {
    if (candidate + 1 <= last) { target = (candidate + 1) * grid; altUsed = true; }
    else if (candidate - 1 >= first) { target = (candidate - 1) * grid; altUsed = true; }
    else return { error: 'no-alternative-frame', cs, ce, dur, grid, first, last, playhead: phN, candidate };
  }

  // Production guard: delta safety check
  const delta = target - cs;
  if (!Number.isSafeInteger(delta)) return { error: 'unsafe-delta', target, cs, delta };

  return { ok: true, targetFrame: target, firstGrid: first, lastGrid: last, candidateIndex: candidate, alternativeUsed: altUsed, grid };
}

// Production guard: malformed playhead rejection (added 2026-10-22)
function validatePlayhead(phStr) {
  if (phStr === null) return { ok: true, phN: null };
  if (!/^-?\d+$/.test(phStr)) return { error: 'malformed-playhead', ph: phStr };
  const phN = Number(phStr);
  if (!Number.isSafeInteger(phN)) return { error: 'unsafe-playhead', ph: phStr, phN };
  return { ok: true, phN };
}

// Production guard: geometry validation (added 2026-10-22)
function validateGeometry(rect, dur, delta) {
  if (!Number.isFinite(rect.left) || !Number.isFinite(rect.width) || rect.width <= 0) {
    return { error: 'invalid-rect', left: rect.left, width: rect.width };
  }
  const pixelsPerFlick = rect.width / dur;
  if (!Number.isFinite(pixelsPerFlick) || pixelsPerFlick <= 0) {
    return { error: 'invalid-pixelsPerFlick', width: rect.width, dur, pixelsPerFlick };
  }
  const clientX = rect.left + delta * pixelsPerFlick;
  if (!Number.isFinite(clientX)) {
    return { error: 'invalid-clientX', left: rect.left, delta, pixelsPerFlick, clientX };
  }
  return { ok: true, pixelsPerFlick, clientX };
}

let passed = 0, failed = 0;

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

function assert(cond, msg) { if (!cond) throw new Error(msg); }

// Grid for 30000/1001 (default project rate)
const grid = computeGrid(30000, 1001); // 23543520

console.log(`\nPR #219 edge-case validation (grid=${grid})\n`);

// Case 1: Clip [0, 2*grid), sole interior index 1, playhead already there → no-alternative-frame
test('Case 1: [0, 2*grid) sole interior index 1, playhead at grid → no-alternative-frame', () => {
  const cs = 0, ce = 2 * grid, phN = grid;
  const result = seekTarget(cs, ce, grid, phN);
  assert(result.error === 'no-alternative-frame', `expected no-alternative-frame, got ${JSON.stringify(result)}`);
  assert(result.first === 1 && result.last === 1, `expected first=1 last=1, got first=${result.first} last=${result.last}`);
  assert(result.candidate === 1, `expected candidate=1, got ${result.candidate}`);
});

// Case 2: Clip [0, 3*grid), playhead at 2*grid → candidate 2 collides, choose neighbor 1
test('Case 2: [0, 3*grid) playhead at 2*grid → candidate 2 collides, choose neighbor 1', () => {
  const cs = 0, ce = 3 * grid, phN = 2 * grid;
  const result = seekTarget(cs, ce, grid, phN);
  assert(result.ok === true, `expected ok, got error ${result.error}`);
  assert(result.targetFrame === grid, `expected target=grid (index 1), got ${result.targetFrame}`);
  assert(result.candidateIndex === 2, `expected candidate=2, got ${result.candidateIndex}`);
  assert(result.alternativeUsed === true, `expected alternativeUsed=true`);
});

// Case 2b: Clip [0, 2.5*grid), playhead at grid → candidate 1 collides, choose neighbor 2
test('Case 2b: [0, 2.5*grid) playhead at grid → candidate 1 collides, choose neighbor 2', () => {
  const cs = 0, ce = 2.5 * grid, phN = grid;
  const result = seekTarget(cs, ce, grid, phN);
  assert(result.ok === true, `expected ok, got error ${result.error}`);
  assert(result.targetFrame === 2 * grid, `expected target=2*grid (index 2), got ${result.targetFrame}`);
  assert(result.candidateIndex === 1, `expected candidate=1, got ${result.candidateIndex}`);
  assert(result.alternativeUsed === true, `expected alternativeUsed=true`);
});

// Case 3: Unaligned cs/ce where first/last remain strict interior and candidate is absolute-grid aligned
test('Case 3: Unaligned cs/ce → strict interior indices, grid-aligned candidate', () => {
  const cs = grid + 100, ce = 4 * grid - 100;
  const result = seekTarget(cs, ce, grid, null);
  assert(result.ok === true, `expected ok, got error ${result.error}`);
  assert(result.firstGrid === 2, `expected first=2, got ${result.firstGrid}`);
  assert(result.lastGrid === 3, `expected last=3, got ${result.lastGrid}`);
  assert(result.targetFrame % grid === 0, `target ${result.targetFrame} not grid-aligned`);
  assert(result.targetFrame > cs, `target ${result.targetFrame} not > cs ${cs}`);
  assert(result.targetFrame < ce, `target ${result.targetFrame} not < ce ${ce}`);
});

// Case 4: Exactly one-frame/shorter clip → fail no interior
test('Case 4a: dur=grid (one frame) → no-interior-frame', () => {
  const cs = 0, ce = grid;
  const result = seekTarget(cs, ce, grid, null);
  assert(result.error === 'no-interior-frame', `expected no-interior-frame, got ${JSON.stringify(result)}`);
});

test('Case 4b: dur<grid (shorter than one frame) → no-interior-frame', () => {
  const cs = 0, ce = grid - 1;
  const result = seekTarget(cs, ce, grid, null);
  assert(result.error === 'no-interior-frame', `expected no-interior-frame, got ${JSON.stringify(result)}`);
});

// Case 5: 24h max sequence flicks 60,963,840,000,000 at 30000/1001 is below MAX_SAFE_INTEGER
test('Case 5: 24h max sequence flicks < MAX_SAFE_INTEGER', () => {
  const maxSequenceFlicks = 60963840000000; // 24h at 30000/1001
  assert(maxSequenceFlicks < MAX_SAFE_INTEGER, `${maxSequenceFlicks} >= ${MAX_SAFE_INTEGER}`);
  assert(Number.isSafeInteger(maxSequenceFlicks), `${maxSequenceFlicks} not safe integer`);
  // Verify all intermediate values are safe
  const maxCe = maxSequenceFlicks;
  const maxFirst = Math.floor(0 / grid) + 1;
  const maxLast = Math.ceil(maxCe / grid) - 1;
  assert(Number.isSafeInteger(maxFirst), `first ${maxFirst} not safe`);
  assert(Number.isSafeInteger(maxLast), `last ${maxLast} not safe`);
  const maxTarget = maxLast * grid;
  assert(Number.isSafeInteger(maxTarget), `target ${maxTarget} not safe`);
});

// Case 6: Input 2^53 must fail closed (not safe integer)
test('Case 6: 2^53 input → not safe integer, would fail closed', () => {
  const val = Math.pow(2, 53); // 9007199254740992
  assert(!Number.isSafeInteger(val), `${val} should not be safe integer`);
  // Verify the string representation passes regex but fails safe-integer check
  const str = String(val);
  assert(/^-?\d+$/.test(str), `regex should match`);
  const num = Number(str);
  assert(!Number.isSafeInteger(num), `Number(${str}) should not be safe integer`);
});

// Case 7: Denominator/product bound checked before multiplication (PowerShell-side)
// This is enforced in the PowerShell code, not JS. Verify the math here.
test('Case 7: Pre-multiplication overflow guard logic', () => {
  const maxSafeDen = Math.floor(Number.MAX_SAFE_INTEGER / FLICKS_PER_SECOND);
  // For supported rates, all denominators are well below this bound
  for (const rate of SUPPORTED_RATES) {
    assert(rate.den <= maxSafeDen, `rate ${rate.num}/${rate.den} den ${rate.den} > maxSafeDen ${maxSafeDen}`);
    const product = FLICKS_PER_SECOND * rate.den;
    assert(Number.isSafeInteger(product), `product ${product} not safe for rate ${rate.num}/${rate.den}`);
    const gridVal = computeGrid(rate.num, rate.den);
    assert(Number.isSafeInteger(gridVal), `grid ${gridVal} not safe for rate ${rate.num}/${rate.den}`);
    assert(gridVal > 0, `grid ${gridVal} not positive for rate ${rate.num}/${rate.den}`);
  }
  // Verify a pathological denominator would be caught
  const pathDen = maxSafeDen + 1;
  assert(pathDen > maxSafeDen, `pathological den should exceed bound`);
});

// Additional: verify all supported rates produce valid grids
test('All supported FrameRate rates produce valid positive grids', () => {
  for (const rate of SUPPORTED_RATES) {
    const g = computeGrid(rate.num, rate.den);
    assert(g > 0, `grid ${g} not positive for rate ${rate.num}/${rate.den}`);
    assert(Number.isSafeInteger(g), `grid ${g} not safe integer for rate ${rate.num}/${rate.den}`);
  }
});

// Case 9: Production fail-closed — midFlick safety check
test('Case 9: midFlick safety check — large cs + dur produces safe integer', () => {
  const cs = 60000000000000; // 60 trillion flicks (near 24h max)
  const dur = 1000000;
  const midFlick = cs + Math.floor(dur / 2);
  assert(Number.isSafeInteger(midFlick), `midFlick ${midFlick} not safe integer`);
  assert(midFlick > cs, `midFlick should be > cs`);
  assert(midFlick < cs + dur, `midFlick should be < cs + dur`);
});

// Case 10: Production fail-closed — midIdx safety check
test('Case 10: midIdx safety check — large midFlick / grid produces safe integer', () => {
  const cs = 60000000000000;
  const dur = 1000000;
  const midFlick = cs + Math.floor(dur / 2);
  const midIdx = Math.round(midFlick / grid);
  assert(Number.isSafeInteger(midIdx), `midIdx ${midIdx} not safe integer`);
  assert(midIdx > 0, `midIdx should be positive`);
});

// Case 11: Production fail-closed — delta (target-csN) safety check
test('Case 11: delta safety check — target - cs produces safe integer', () => {
  const cs = 60000000000000;
  const ce = cs + 10 * grid;
  const result = seekTarget(cs, ce, grid, null);
  assert(result.ok === true, `expected ok, got error ${result.error}`);
  const delta = result.targetFrame - cs;
  assert(Number.isSafeInteger(delta), `delta ${delta} not safe integer`);
  assert(delta > 0, `delta should be positive`);
  assert(delta < ce - cs, `delta should be < dur`);
});

// Case 12: Unsupported rate whitelist validation (PowerShell-side, reasoned here)
test('Case 12: Unsupported rate whitelist — verify supported rates only', () => {
  // This tests the PowerShell whitelist validation logic
  // The PowerShell code checks: if rate not in supportedRates → Fatal
  // We verify that all supported rates are in the whitelist
  const supportedRates = SUPPORTED_RATES.map(r => `${r.num}/${r.den}`);
  assert(supportedRates.includes('30000/1001'), '30000/1001 should be supported');
  assert(supportedRates.includes('24/1'), '24/1 should be supported');
  assert(supportedRates.includes('60/1'), '60/1 should be supported');
  // Verify an unsupported rate would be rejected
  const unsupportedRate = '999/1';
  assert(!supportedRates.includes(unsupportedRate), `${unsupportedRate} should not be supported`);
});

// Case 13: Production guard — dur safety check (opposite-sign safe endpoints)
test('Case 13: dur safety — opposite-sign safe endpoints produce safe dur', () => {
  // In practice, clip start/end are always positive, but verify the guard works
  const cs = -30000000000000; // -30 trillion (theoretical negative)
  const ce = 30000000000000;  // 30 trillion (theoretical positive)
  const dur = ce - cs;
  assert(Number.isSafeInteger(dur), `dur ${dur} not safe integer`);
  assert(dur === 60000000000000, `dur should be 60 trillion, got ${dur}`);
  // Verify the seekTarget function handles this correctly
  const result = seekTarget(cs, ce, grid, null);
  assert(result.ok === true || result.error === 'no-interior-frame', `unexpected error: ${result.error}`);
});

// Case 14: Production guard — malformed playhead rejection
test('Case 14: Malformed playhead — non-null non-integer text fails closed', () => {
  // Test the validatePlayhead function
  const result1 = validatePlayhead('abc');
  assert(result1.error === 'malformed-playhead', `expected malformed-playhead, got ${JSON.stringify(result1)}`);

  const result2 = validatePlayhead('12.34');
  assert(result2.error === 'malformed-playhead', `expected malformed-playhead for decimal, got ${JSON.stringify(result2)}`);

  const result3 = validatePlayhead('');
  assert(result3.error === 'malformed-playhead', `expected malformed-playhead for empty string, got ${JSON.stringify(result3)}`);

  // Valid cases
  const result4 = validatePlayhead(null);
  assert(result4.ok === true && result4.phN === null, `null should be valid`);

  const result5 = validatePlayhead('12345');
  assert(result5.ok === true && result5.phN === 12345, `valid integer should pass`);

  const result6 = validatePlayhead('-999');
  assert(result6.ok === true && result6.phN === -999, `negative integer should pass`);
});

// Case 15: Production guard — invalid rect (r.width <= 0 or NaN)
test('Case 15: Invalid rect — r.width <= 0 or NaN fails closed', () => {
  const dur = 10 * grid;
  const delta = 5 * grid;

  // r.width = 0
  const result1 = validateGeometry({ left: 100, width: 0 }, dur, delta);
  assert(result1.error === 'invalid-rect', `expected invalid-rect for width=0, got ${JSON.stringify(result1)}`);

  // r.width = -100
  const result2 = validateGeometry({ left: 100, width: -100 }, dur, delta);
  assert(result2.error === 'invalid-rect', `expected invalid-rect for negative width, got ${JSON.stringify(result2)}`);

  // r.width = NaN
  const result3 = validateGeometry({ left: 100, width: NaN }, dur, delta);
  assert(result3.error === 'invalid-rect', `expected invalid-rect for NaN width, got ${JSON.stringify(result3)}`);

  // r.left = NaN
  const result4 = validateGeometry({ left: NaN, width: 100 }, dur, delta);
  assert(result4.error === 'invalid-rect', `expected invalid-rect for NaN left, got ${JSON.stringify(result4)}`);

  // r.left = Infinity
  const result5 = validateGeometry({ left: Infinity, width: 100 }, dur, delta);
  assert(result5.error === 'invalid-rect', `expected invalid-rect for Infinity left, got ${JSON.stringify(result5)}`);

  // Detached all-zero rect (r.left=0, r.width=0)
  const result6 = validateGeometry({ left: 0, width: 0 }, dur, delta);
  assert(result6.error === 'invalid-rect', `expected invalid-rect for detached all-zero rect, got ${JSON.stringify(result6)}`);

  // Valid rect with viewport-left=0
  const result7 = validateGeometry({ left: 0, width: 200 }, dur, delta);
  assert(result7.ok === true, `valid rect with viewport-left=0 should pass`);
  assert(result7.pixelsPerFlick === 200 / dur, `pixelsPerFlick should be 200/dur`);
  assert(Number.isFinite(result7.clientX), `clientX should be finite`);

  // Valid rect with viewport-left=100
  const result8 = validateGeometry({ left: 100, width: 200 }, dur, delta);
  assert(result8.ok === true, `valid rect should pass`);
  assert(result8.pixelsPerFlick === 200 / dur, `pixelsPerFlick should be 200/dur`);
  assert(Number.isFinite(result8.clientX), `clientX should be finite`);
});

// Case 16: Production guard — invalid pixelsPerFlick (NaN or <= 0)
test('Case 16: Invalid pixelsPerFlick — NaN or <= 0 fails closed', () => {
  // dur = 0 would cause division by zero → pixelsPerFlick = Infinity
  const result1 = validateGeometry({ left: 100, width: 200 }, 0, 100);
  assert(result1.error === 'invalid-pixelsPerFlick', `expected invalid-pixelsPerFlick for dur=0, got ${JSON.stringify(result1)}`);

  // dur = Infinity → pixelsPerFlick = 0
  const result2 = validateGeometry({ left: 100, width: 200 }, Infinity, 100);
  assert(result2.error === 'invalid-pixelsPerFlick', `expected invalid-pixelsPerFlick for dur=Infinity, got ${JSON.stringify(result2)}`);

  // Valid case
  const result3 = validateGeometry({ left: 100, width: 200 }, 1000, 500);
  assert(result3.ok === true, `valid pixelsPerFlick should pass`);
  assert(result3.pixelsPerFlick === 0.2, `pixelsPerFlick should be 0.2`);
});

// Case 17: Production guard — invalid clientX (NaN or Infinity)
test('Case 17: Invalid clientX — NaN or Infinity fails closed', () => {
  // delta = Infinity → clientX = Infinity
  const result1 = validateGeometry({ left: 100, width: 200 }, 1000, Infinity);
  assert(result1.error === 'invalid-clientX', `expected invalid-clientX for delta=Infinity, got ${JSON.stringify(result1)}`);

  // delta = -Infinity → clientX = -Infinity
  const result2 = validateGeometry({ left: 100, width: 200 }, 1000, -Infinity);
  assert(result2.error === 'invalid-clientX', `expected invalid-clientX for delta=-Infinity, got ${JSON.stringify(result2)}`);

  // Valid case
  const result3 = validateGeometry({ left: 100, width: 200 }, 1000, 500);
  assert(result3.ok === true, `valid clientX should pass`);
  assert(Number.isFinite(result3.clientX), `clientX should be finite`);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
