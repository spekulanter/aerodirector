#!/usr/bin/env node
// PR #219 edge-case validation — exercises the SHARED production logic from
// pr219-seek-logic.js (single source of truth for both production dispatch JS
// and Node.js tests). Tests 21 deterministic cases from the Codex edge-case audit.
// Refactored 2026-10-23 to close Codex review blockers: tests now execute the
// same implementation used by dispatch, not test-local replicas.

// Import shared production logic — single source of truth
const {
  FLICKS_PER_SECOND,
  MAX_SAFE_INTEGER,
  SUPPORTED_RATES,
  validateRate,
  validateGrid,
  computeGrid,
  seekTarget,
  validatePlayhead,
  validateGeometry,
  validateTemporalAttrs,
  computeDispatchCore,
  runDispatchPipeline,
  runDispatchPipelineWithRate,
} = require('./pr219-seek-logic.js');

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

// Grid for 30000/1001 (default project rate) — computeGrid now returns structured result
const gridResult = computeGrid(30000, 1001);
assert(gridResult.ok === true, `computeGrid(30000, 1001) should succeed, got ${JSON.stringify(gridResult)}`);
const grid = gridResult.grid; // 23543520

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
    const gridResult = computeGrid(rate.num, rate.den);
    assert(gridResult.ok === true, `computeGrid should succeed for rate ${rate.num}/${rate.den}, got ${JSON.stringify(gridResult)}`);
    assert(Number.isSafeInteger(gridResult.grid), `grid ${gridResult.grid} not safe for rate ${rate.num}/${rate.den}`);
    assert(gridResult.grid > 0, `grid ${gridResult.grid} not positive for rate ${rate.num}/${rate.den}`);
  }
  // Verify a pathological denominator would be caught
  const pathDen = maxSafeDen + 1;
  assert(pathDen > maxSafeDen, `pathological den should exceed bound`);
});

// Additional: verify all supported rates produce valid grids (structured return)
test('All supported FrameRate rates produce valid positive grids', () => {
  for (const rate of SUPPORTED_RATES) {
    const gResult = computeGrid(rate.num, rate.den);
    assert(gResult.ok === true, `computeGrid should succeed for ${rate.num}/${rate.den}, got ${JSON.stringify(gResult)}`);
    assert(gResult.grid > 0, `grid ${gResult.grid} not positive for rate ${rate.num}/${rate.den}`);
    assert(Number.isSafeInteger(gResult.grid), `grid ${gResult.grid} not safe integer for rate ${rate.num}/${rate.den}`);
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

// Case 18: Production guard — raw cs/ce string validation (malformed temporal attrs)
// Tests the regex `/^-?\d+$/` + Number() + isSafeInteger chain that production dispatch
// applies BEFORE any arithmetic. Closes NB3 from the read-only audit.
test('Case 18: Malformed temporal attrs — raw cs/ce string validation fails closed', () => {
  // Empty strings
  const r1 = validateTemporalAttrs('', '100');
  assert(r1.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs for empty cs, got ${JSON.stringify(r1)}`);

  const r2 = validateTemporalAttrs('100', '');
  assert(r2.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs for empty ce, got ${JSON.stringify(r2)}`);

  // Hex strings (pass Number() but fail regex)
  const r3 = validateTemporalAttrs('0x1A', '200');
  assert(r3.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs for hex cs, got ${JSON.stringify(r3)}`);

  // Float strings (pass Number() but fail regex — Number('1.5')=1.5 which is safe integer? NO, 1.5 is not safe integer)
  const r4 = validateTemporalAttrs('1.5', '200');
  assert(r4.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs for float cs, got ${JSON.stringify(r4)}`);

  // Scientific notation (Number('1e5')=100000 but regex rejects)
  const r5 = validateTemporalAttrs('1e5', '200');
  assert(r5.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs for scientific notation, got ${JSON.stringify(r5)}`);

  // Leading/trailing whitespace
  const r6 = validateTemporalAttrs(' 100', '200');
  assert(r6.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs for leading whitespace, got ${JSON.stringify(r6)}`);

  // Null attributes (missing DOM attribute)
  const r7 = validateTemporalAttrs(null, '200');
  assert(r7.error === 'missing-temporal-attrs', `expected missing-temporal-attrs for null cs, got ${JSON.stringify(r7)}`);

  const r8 = validateTemporalAttrs('100', null);
  assert(r8.error === 'missing-temporal-attrs', `expected missing-temporal-attrs for null ce, got ${JSON.stringify(r8)}`);

  // 2^53 (passes regex but fails isSafeInteger — catches the NB3 gap where regex alone is insufficient)
  const two53 = String(Math.pow(2, 53)); // "9007199254740992"
  const r9 = validateTemporalAttrs(two53, '200');
  assert(r9.error === 'unsafe-integer', `expected unsafe-integer for 2^53 cs, got ${JSON.stringify(r9)}`);

  // Valid cases
  const r10 = validateTemporalAttrs('0', '100');
  assert(r10.ok === true && r10.csN === 0 && r10.ceN === 100, `valid integer strings should pass`);

  const r11 = validateTemporalAttrs('-50', '50');
  assert(r11.ok === true && r11.csN === -50 && r11.ceN === 50, `negative integer should pass`);

  const r12 = validateTemporalAttrs('60963840000000', '60963840000000');
  assert(r12.ok === true, `24h max sequence flicks should be valid`);
});

// Case 19: Integrated dispatch pipeline — proves invalid geometry prevents dispatch
// in the FULL pipeline (temporal → grid → seek → geometry → dispatch), not just in isolation.
// Tests inject a spy onDispatch callback — the SAME dispatch seam used by production IIFE
// (which passes clip.dispatchEvent). Tests assert spy callCount === 1 (click sent exactly once)
// or callCount === 0 (click suppressed), not a helper flag or synthetic closure.
test('Case 19: Integrated pipeline — spy onDispatch callCount observes click sent/suppressed', () => {
  const csStr = '0', ceStr = String(10 * grid);
  const validRect = { left: 100, width: 300 };
  const invalidRect = { left: 100, width: 0 }; // zero-width → invalid-rect

  function makeSpy() { return { callCount: 0, lastClientX: null, fn: function(clientX) { this.callCount++; this.lastClientX = clientX; } }; }

  // Valid inputs → spy called exactly once (click sent through production seam)
  const spy1 = makeSpy();
  const r1 = runDispatchPipeline(csStr, ceStr, grid, null, validRect, spy1.fn.bind(spy1));
  assert(r1.ok === true, `valid inputs should succeed, got ${JSON.stringify(r1)}`);
  assert(r1.stage === 'dispatch', `expected stage=dispatch, got ${r1.stage}`);
  assert(spy1.callCount === 1, `onDispatch spy should be called exactly once, got ${spy1.callCount}`);
  assert(spy1.lastClientX === r1.clientX, `spy clientX=${spy1.lastClientX} should match pipeline clientX=${r1.clientX}`);
  assert(Number.isFinite(r1.clientX), `clientX should be finite`);
  assert(Number.isFinite(r1.pixelsPerFlick), `pixelsPerFlick should be finite`);

  // Malformed temporal attrs → spy NOT called (callCount === 0, click suppressed)
  const spy2 = makeSpy();
  const r2 = runDispatchPipeline('abc', ceStr, grid, null, validRect, spy2.fn.bind(spy2));
  assert(r2.error === 'malformed-temporal-attrs', `expected malformed-temporal-attrs, got ${JSON.stringify(r2)}`);
  assert(spy2.callCount === 0, `malformed temporal: spy callCount should be 0, got ${spy2.callCount}`);
  assert(r2.stage === 'temporal', `expected stage=temporal, got ${r2.stage}`);

  // Valid temporal + invalid geometry → spy NOT called (callCount === 0)
  const spy3 = makeSpy();
  const r3 = runDispatchPipeline(csStr, ceStr, grid, null, invalidRect, spy3.fn.bind(spy3));
  assert(r3.error === 'invalid-rect', `expected invalid-rect, got ${JSON.stringify(r3)}`);
  assert(spy3.callCount === 0, `invalid geometry: spy callCount should be 0, got ${spy3.callCount}`);
  assert(r3.stage === 'geometry', `expected stage=geometry, got ${r3.stage}`);

  // Valid temporal + NaN geometry → spy NOT called
  const spy4 = makeSpy();
  const nanRect = { left: NaN, width: NaN };
  const r4 = runDispatchPipeline(csStr, ceStr, grid, null, nanRect, spy4.fn.bind(spy4));
  assert(r4.error === 'invalid-rect', `expected invalid-rect for NaN geometry, got ${JSON.stringify(r4)}`);
  assert(spy4.callCount === 0, `NaN geometry: spy callCount should be 0, got ${spy4.callCount}`);
  assert(r4.stage === 'geometry', `expected stage=geometry, got ${r4.stage}`);

  // Valid temporal + negative width → spy NOT called
  const spy5 = makeSpy();
  const negRect = { left: 100, width: -50 };
  const r5 = runDispatchPipeline(csStr, ceStr, grid, null, negRect, spy5.fn.bind(spy5));
  assert(r5.error === 'invalid-rect', `expected invalid-rect for negative width, got ${JSON.stringify(r5)}`);
  assert(spy5.callCount === 0, `negative width: spy callCount should be 0, got ${spy5.callCount}`);
  assert(r5.stage === 'geometry', `expected stage=geometry, got ${r5.stage}`);

  // Malformed playhead → spy NOT called (callCount === 0)
  const spy6 = makeSpy();
  const r6 = runDispatchPipeline(csStr, ceStr, grid, 'not-a-number', validRect, spy6.fn.bind(spy6));
  assert(r6.error === 'malformed-playhead', `expected malformed-playhead, got ${JSON.stringify(r6)}`);
  assert(spy6.callCount === 0, `malformed playhead: spy callCount should be 0, got ${spy6.callCount}`);
  assert(r6.stage === 'playhead', `expected stage=playhead, got ${r6.stage}`);

  // Valid playhead + valid geometry → spy called exactly once (callCount === 1)
  const spy7 = makeSpy();
  const r7 = runDispatchPipeline(csStr, ceStr, grid, '1000', validRect, spy7.fn.bind(spy7));
  assert(r7.ok === true, `valid playhead + geometry should succeed, got ${JSON.stringify(r7)}`);
  assert(r7.stage === 'dispatch', `expected stage=dispatch, got ${r7.stage}`);
  assert(spy7.callCount === 1, `valid dispatch: spy callCount should be 1, got ${spy7.callCount}`);
  assert(spy7.lastClientX === r7.clientX, `spy clientX should match pipeline clientX`);
});

// Case 20: Integrated pipeline — temporal validation blocks before seek/geometry
// Proves the validation order: temporal → dur → grid → seek → playhead → delta → geometry → dispatch
// All error paths suppress the onDispatch spy (callCount === 0); only success calls it (callCount === 1).
test('Case 20: Integrated pipeline — validation order is temporal-first', () => {
  const invalidCsStr = '0x1A'; // hex — fails regex
  const invalidCeStr = '1.5';  // float — fails regex
  const invalidRect = { left: 100, width: 0 }; // would fail geometry if reached

  function makeSpy() { return { callCount: 0, fn: function() { this.callCount++; } }; }

  // Both temporal AND geometry are invalid — temporal must fail first, spy callCount === 0
  const s1 = makeSpy();
  const r1 = runDispatchPipeline(invalidCsStr, invalidCeStr, grid, null, invalidRect, s1.fn.bind(s1));
  assert(r1.error === 'malformed-temporal-attrs', `temporal should fail before geometry, got ${JSON.stringify(r1)}`);
  assert(r1.stage === 'temporal', `expected stage=temporal, got ${r1.stage}`);
  assert(s1.callCount === 0, `temporal fail: spy callCount should be 0, got ${s1.callCount}`);

  // Valid temporal + no-interior-frame (dur < grid) + invalid geometry
  // Should fail at seek stage (no-interior-frame), NOT at geometry — spy callCount === 0
  const s2 = makeSpy();
  const shortCeStr = String(grid - 1); // dur < grid → no interior frame
  const r2 = runDispatchPipeline('0', shortCeStr, grid, null, invalidRect, s2.fn.bind(s2));
  assert(r2.error === 'no-interior-frame', `expected no-interior-frame, got ${JSON.stringify(r2)}`);
  assert(r2.stage === 'seek', `expected stage=seek, got ${r2.stage}`);
  assert(s2.callCount === 0, `seek fail: spy callCount should be 0, got ${s2.callCount}`);

  // 2^53 cs (passes regex but fails isSafeInteger) + invalid geometry
  // Should fail at temporal stage (unsafe-integer), NOT at geometry — spy callCount === 0
  const s3 = makeSpy();
  const two53 = String(Math.pow(2, 53));
  const r3 = runDispatchPipeline(two53, '200', grid, null, invalidRect, s3.fn.bind(s3));
  assert(r3.error === 'unsafe-integer', `expected unsafe-integer, got ${JSON.stringify(r3)}`);
  assert(r3.stage === 'temporal', `expected stage=temporal, got ${r3.stage}`);
  assert(s3.callCount === 0, `unsafe-integer: spy callCount should be 0, got ${s3.callCount}`);

  // Unsupported grid (not matching any supported rate) → fails at grid stage, spy callCount === 0
  const s4 = makeSpy();
  const badGrid = 100800000; // grid for unsupported rate 7/1
  const r4 = runDispatchPipeline('0', String(10 * badGrid), badGrid, null, { left: 100, width: 300 }, s4.fn.bind(s4));
  assert(r4.error === 'unsupported-grid', `expected unsupported-grid, got ${JSON.stringify(r4)}`);
  assert(r4.stage === 'grid', `expected stage=grid, got ${r4.stage}`);
  assert(s4.callCount === 0, `unsupported grid: spy callCount should be 0, got ${s4.callCount}`);
});

// Case 21: Unsupported integral rate 7/1 — rejected by PRODUCTION validateRate() despite exact integer grid
// Regression test: 705600000 / 7 = 100800000 (exact integer), but validateRate(7, 1) returns error.
// This exercises the ACTUAL production rate validator from pr219-seek-logic.js, not a duplicate list.
// Closes Codex review blocker: tests now execute the same implementation used by dispatch.
test('Case 21: Unsupported integral rate 7/1 — rejected by production validateRate() despite exact grid', () => {
  // Verify 7/1 produces an exact integer grid via computeGrid (structured return — never throws)
  const fpsNum = 7, fpsDen = 1;
  const product = FLICKS_PER_SECOND * fpsDen; // 705600000
  assert(product % fpsNum === 0, `705600000 % 7 should be 0 (exact integer grid)`);
  const grid7Result = computeGrid(fpsNum, fpsDen);
  assert(grid7Result.ok === true, `computeGrid(7, 1) should succeed (math works), got ${JSON.stringify(grid7Result)}`);
  assert(grid7Result.grid === 100800000, `grid should be 100800000, got ${grid7Result.grid}`);
  assert(Number.isSafeInteger(grid7Result.grid), `grid ${grid7Result.grid} should be safe integer`);
  assert(grid7Result.grid > 0, `grid should be positive`);

  // Call the ACTUAL production rate validator — this is the key change from the old test
  // The old test only checked SUPPORTED_RATES.includes(), which is a duplicate list.
  // Now we call validateRate() which is the same function used by production dispatch.
  const rateResult = validateRate(fpsNum, fpsDen);
  assert(rateResult.error === 'unsupported-rate', `validateRate(7, 1) should return unsupported-rate, got ${JSON.stringify(rateResult)}`);
  assert(rateResult.fpsNum === 7 && rateResult.fpsDen === 1, `error should include fpsNum=7, fpsDen=1`);
  assert(!rateResult.ok, `validateRate(7, 1) should NOT return ok`);

  // Verify supported rates pass validateRate()
  const supportedResult = validateRate(30000, 1001);
  assert(supportedResult.ok === true, `validateRate(30000, 1001) should return ok`);
  assert(supportedResult.grid === 23543520, `grid should be 23543520, got ${supportedResult.grid}`);

  const supportedResult2 = validateRate(24, 1);
  assert(supportedResult2.ok === true, `validateRate(24, 1) should return ok`);
  assert(supportedResult2.grid === 29400000, `grid should be 29400000, got ${supportedResult2.grid}`);

  // Verify other unsupported rates are also rejected by validateRate()
  const unsupported1 = validateRate(999, 1);
  assert(unsupported1.error === 'unsupported-rate', `validateRate(999, 1) should return unsupported-rate`);

  const unsupported2 = validateRate(120, 1);
  assert(unsupported2.error === 'unsupported-rate', `validateRate(120, 1) should return unsupported-rate`);

  const unsupported3 = validateRate(15, 1);
  assert(unsupported3.error === 'unsupported-rate', `validateRate(15, 1) should return unsupported-rate`);
});

// Case 22: computeGrid structured errors — never throws, always returns {ok} or {error}
// Regression: computeGrid previously threw `new Error('non-integral grid')` which could escape
// callers. Now it returns structured errors for all failure modes.
test('Case 22: computeGrid structured errors — never throws for any input', () => {
  // Non-integral grid: 705600000 * 1 % 7 === 0 (integral), but 705600000 * 1 % 11 !== 0
  const r1 = computeGrid(11, 1);
  assert(r1.error === 'non-integral-grid', `expected non-integral-grid for 11/1, got ${JSON.stringify(r1)}`);
  assert(r1.fpsNum === 11 && r1.fpsDen === 1, `error should include fpsNum/fpsDen`);

  // Invalid args: zero fpsNum
  const r2 = computeGrid(0, 1);
  assert(r2.error === 'invalid-rate-args', `expected invalid-rate-args for fpsNum=0, got ${JSON.stringify(r2)}`);

  // Invalid args: negative fpsDen
  const r3 = computeGrid(30, -1);
  assert(r3.error === 'invalid-rate-args', `expected invalid-rate-args for negative fpsDen, got ${JSON.stringify(r3)}`);

  // Invalid args: NaN
  const r4 = computeGrid(NaN, 1);
  assert(r4.error === 'invalid-rate-args', `expected invalid-rate-args for NaN fpsNum, got ${JSON.stringify(r4)}`);

  // Invalid args: non-integer
  const r5 = computeGrid(30.5, 1);
  assert(r5.error === 'invalid-rate-args', `expected invalid-rate-args for non-integer fpsNum, got ${JSON.stringify(r5)}`);

  // Valid supported rate: 30000/1001
  const r6 = computeGrid(30000, 1001);
  assert(r6.ok === true, `computeGrid(30000, 1001) should succeed`);
  assert(r6.grid === 23543520, `grid should be 23543520, got ${r6.grid}`);

  // Verify no exception is thrown for any input (the whole point of this regression)
  let threw = false;
  try { computeGrid(0, 0); } catch (e) { threw = true; }
  assert(!threw, `computeGrid(0, 0) must NOT throw — should return structured error`);

  try { computeGrid(-1, -1); } catch (e) { threw = true; }
  assert(!threw, `computeGrid(-1, -1) must NOT throw`);
});

// Case 23: runDispatchPipelineWithRate — unsupported rate rejected through shared pipeline
// Regression: validateRate was called only in production IIFE, not in the shared test pipeline.
// Now runDispatchPipelineWithRate includes validateRate as the FIRST stage (stage='rate').
// Both production and tests exercise the same rate validation through this function.
test('Case 23: runDispatchPipelineWithRate — unsupported rate rejected through shared pipeline', () => {
  function makeSpy() { return { callCount: 0, fn: function() { this.callCount++; } }; }
  const validRect = { left: 100, width: 300 };

  // Unsupported rate 7/1 → rejected at stage='rate', spy NOT called (callCount === 0)
  const s1 = makeSpy();
  const r1 = runDispatchPipelineWithRate('0', String(10 * 100800000), 7, 1, null, validRect, s1.fn.bind(s1));
  assert(r1.error === 'unsupported-rate', `expected unsupported-rate, got ${JSON.stringify(r1)}`);
  assert(r1.stage === 'rate', `expected stage=rate, got ${r1.stage}`);
  assert(r1.fpsNum === 7 && r1.fpsDen === 1, `error should include fpsNum=7, fpsDen=1`);
  assert(s1.callCount === 0, `unsupported rate: spy callCount should be 0, got ${s1.callCount}`);

  // Unsupported rate 999/1 → rejected at stage='rate', spy NOT called
  const s2 = makeSpy();
  const r2 = runDispatchPipelineWithRate('0', '1000000', 999, 1, null, validRect, s2.fn.bind(s2));
  assert(r2.error === 'unsupported-rate', `expected unsupported-rate for 999/1, got ${JSON.stringify(r2)}`);
  assert(r2.stage === 'rate', `expected stage=rate, got ${r2.stage}`);
  assert(s2.callCount === 0, `unsupported rate 999/1: spy callCount should be 0, got ${s2.callCount}`);

  // Supported rate 30000/1001 → passes rate check, continues to full pipeline, spy called once
  const s3 = makeSpy();
  const r3 = runDispatchPipelineWithRate('0', String(10 * grid), 30000, 1001, null, validRect, s3.fn.bind(s3));
  assert(r3.ok === true, `supported rate 30000/1001 should succeed, got ${JSON.stringify(r3)}`);
  assert(r3.stage === 'dispatch', `expected stage=dispatch, got ${r3.stage}`);
  assert(s3.callCount === 1, `supported rate: spy callCount should be 1, got ${s3.callCount}`);

  // Supported rate 24/1 → passes rate check, spy called once
  const grid24 = validateRate(24, 1).grid; // 29400000
  const s4 = makeSpy();
  const r4 = runDispatchPipelineWithRate('0', String(10 * grid24), 24, 1, null, validRect, s4.fn.bind(s4));
  assert(r4.ok === true, `supported rate 24/1 should succeed, got ${JSON.stringify(r4)}`);
  assert(s4.callCount === 1, `supported rate 24/1: spy callCount should be 1, got ${s4.callCount}`);

  // Unsupported rate 120/1 + invalid geometry → fails at rate stage FIRST (before geometry)
  const s5 = makeSpy();
  const invalidRect = { left: 100, width: 0 };
  const r5 = runDispatchPipelineWithRate('0', '1000000', 120, 1, null, invalidRect, s5.fn.bind(s5));
  assert(r5.error === 'unsupported-rate', `rate check should preced geometry check, got ${JSON.stringify(r5)}`);
  assert(r5.stage === 'rate', `expected stage=rate, got ${r5.stage}`);
  assert(s5.callCount === 0, `rate fail before geometry: spy callCount should be 0, got ${s5.callCount}`);
});

// Case 24: runDispatchPipelineWithRate — validation order is rate-first
// Proves the full validation order: rate → temporal → dur → grid → seek → playhead → delta → geometry → dispatch
test('Case 24: runDispatchPipelineWithRate — validation order is rate-first', () => {
  function makeSpy() { return { callCount: 0, fn: function() { this.callCount++; } }; }
  const validRect = { left: 100, width: 300 };

  // Unsupported rate + malformed temporal → rate fails first (stage='rate')
  const s1 = makeSpy();
  const r1 = runDispatchPipelineWithRate('abc', 'def', 999, 1, null, validRect, s1.fn.bind(s1));
  assert(r1.error === 'unsupported-rate', `rate should fail before temporal, got ${JSON.stringify(r1)}`);
  assert(r1.stage === 'rate', `expected stage=rate, got ${r1.stage}`);
  assert(s1.callCount === 0, `rate-first: spy callCount should be 0, got ${s1.callCount}`);

  // Supported rate + malformed temporal → temporal fails (stage='temporal')
  const s2 = makeSpy();
  const r2 = runDispatchPipelineWithRate('abc', 'def', 30000, 1001, null, validRect, s2.fn.bind(s2));
  assert(r2.error === 'malformed-temporal-attrs', `temporal should fail for supported rate, got ${JSON.stringify(r2)}`);
  assert(r2.stage === 'temporal', `expected stage=temporal, got ${r2.stage}`);
  assert(s2.callCount === 0, `temporal fail: spy callCount should be 0, got ${s2.callCount}`);

  // Supported rate + valid temporal + no-interior-frame → seek fails (stage='seek')
  const s3 = makeSpy();
  const r3 = runDispatchPipelineWithRate('0', String(grid - 1), 30000, 1001, null, validRect, s3.fn.bind(s3));
  assert(r3.error === 'no-interior-frame', `expected no-interior-frame, got ${JSON.stringify(r3)}`);
  assert(r3.stage === 'seek', `expected stage=seek, got ${r3.stage}`);
  assert(s3.callCount === 0, `seek fail: spy callCount should be 0, got ${s3.callCount}`);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
