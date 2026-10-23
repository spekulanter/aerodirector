// PR #219 shared seek/geometry/playhead logic — single source of truth for both
// production dispatch JS (native-ui-smoke.ps1) and Node.js edge-case tests.
// Extracted 2026-10-23 to close Codex review blockers: tests now execute the
// same implementation used by dispatch, not test-local replicas.

const FLICKS_PER_SECOND = 705600000;
const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER; // 2^53 - 1

// Supported FrameRate enum rates (from crates/aero-core/src/time.rs:274-300)
// This is the single source of truth for the rate whitelist. Both the PowerShell
// smoke script and Node.js tests must use this list (or a direct copy kept in sync).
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

// Validate frame rate against the supported whitelist.
// Returns { ok: true, grid } for supported rates, { error: 'unsupported-rate' } for unsupported.
// This is the production rate validator — tests exercise this directly, not a duplicate list.
// Never throws — computeGrid returns structured errors, and this function propagates them.
function validateRate(fpsNum, fpsDen) {
  const isSupported = SUPPORTED_RATES.some(r => r.num === fpsNum && r.den === fpsDen);
  if (!isSupported) return { error: 'unsupported-rate', fpsNum, fpsDen };
  const gridResult = computeGrid(fpsNum, fpsDen);
  if (gridResult.error) return { error: gridResult.error, fpsNum: fpsNum, fpsDen: fpsDen };
  return { ok: true, grid: gridResult.grid };
}

// Validate that a pre-computed grid value corresponds to a supported rate.
// Called by production dispatch IIFE to verify the grid (derived from project.json
// core.frame_rate by PowerShell) matches the shared SUPPORTED_RATES whitelist.
// Returns { ok: true, rate: {num,den} } or { error: 'unsupported-grid', grid }.
// Never throws — computeGrid returns structured errors, and this function handles them.
function validateGrid(grid) {
  if (!Number.isSafeInteger(grid) || grid <= 0) {
    return { error: 'unsafe-grid', grid };
  }
  for (const rate of SUPPORTED_RATES) {
    const gridResult = computeGrid(rate.num, rate.den);
    if (gridResult.ok && gridResult.grid === grid) {
      return { ok: true, rate };
    }
  }
  return { error: 'unsupported-grid', grid };
}

// computeGrid returns a structured result — never throws.
// Returns { ok: true, grid } for integral grids, { error: 'non-integral-grid' } otherwise.
// Callers must check the result; no unexpected exceptions escape this function.
function computeGrid(fpsNum, fpsDen) {
  if (!Number.isSafeInteger(fpsNum) || !Number.isSafeInteger(fpsDen) || fpsNum <= 0 || fpsDen <= 0) {
    return { error: 'invalid-rate-args', fpsNum: fpsNum, fpsDen: fpsDen };
  }
  const product = FLICKS_PER_SECOND * fpsDen;
  if (!Number.isSafeInteger(product)) {
    return { error: 'unsafe-product', fpsNum: fpsNum, fpsDen: fpsDen, product: product };
  }
  if (product % fpsNum !== 0) return { error: 'non-integral-grid', fpsNum: fpsNum, fpsDen: fpsDen };
  return { ok: true, grid: product / fpsNum };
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

// Production guard: raw cs/ce string validation (added 2026-10-23, commit 9fdbc17)
// Mirrors the production dispatch JS regex + Number() + isSafeInteger chain.
function validateTemporalAttrs(csStr, ceStr) {
  if (csStr === null || ceStr === null) return { error: 'missing-temporal-attrs', cs: csStr, ce: ceStr };
  const intRe = /^-?\d+$/;
  if (!intRe.test(csStr) || !intRe.test(ceStr)) return { error: 'malformed-temporal-attrs', cs: csStr, ce: ceStr };
  const csN = Number(csStr), ceN = Number(ceStr);
  if (!Number.isSafeInteger(csN) || !Number.isSafeInteger(ceN)) return { error: 'unsafe-integer', cs: csStr, ce: ceStr, csN, ceN };
  return { ok: true, csN, ceN };
}

// Shared pure dispatch computation — single seam used by both production IIFE (native-ui-smoke.ps1)
// and Node.js test pipeline (runDispatchPipeline). Chains: temporal → dur → grid → seek → playhead
// → delta → geometry → onDispatch. The onDispatch callback is the dispatch seam: production passes
// a real DOM dispatchEvent adapter; tests pass an observable adapter to assert click sent/suppressed.
// Returns { ok, ...result } on success (after onDispatch runs) or { error, stage } on failure.
function computeDispatchCore(csN, ceN, grid, phStr, rect, onDispatch) {
  // Stage 1: dur safety
  const dur = ceN - csN;
  if (!Number.isSafeInteger(dur)) return { error: 'unsafe-dur', csN: csN, ceN: ceN, dur: dur, stage: 'dur' };

  // Stage 2: grid validation (caller must call validateRate before this for explicit rate check)
  const gridCheck = validateGrid(grid);
  if (gridCheck.error) return { error: gridCheck.error, grid: grid, stage: 'grid' };

  // Stage 3: seek target — first without playhead to verify interior frame exists
  const seek = seekTarget(csN, ceN, grid, null);
  if (seek.error) {
    var phPre = validatePlayhead(phStr);
    if (phPre.error) return { error: phPre.error, stage: 'playhead' };
    return { error: seek.error, stage: 'seek' };
  }

  // Stage 4: playhead validation
  var phResult = validatePlayhead(phStr);
  if (phResult.error) return { error: phResult.error, stage: 'playhead' };

  // Stage 5: seek with actual playhead for collision handling
  var seekWithPh = seekTarget(csN, ceN, grid, phResult.phN);
  if (seekWithPh.error) return { error: seekWithPh.error, stage: 'seek' };

  // Stage 6: delta safety
  var delta = seekWithPh.targetFrame - csN;
  if (!Number.isSafeInteger(delta)) return { error: 'unsafe-delta', target: seekWithPh.targetFrame, cs: csN, delta: delta, stage: 'delta' };

  // Stage 7: geometry validation
  var geom = validateGeometry(rect, dur, delta);
  if (geom.error) return { error: geom.error, stage: 'geometry' };

  // Stage 8: dispatch via adapter — production calls dispatchEvent, tests observe the call
  onDispatch(geom.clientX);

  return {
    ok: true,
    stage: 'dispatch',
    targetFrame: seekWithPh.targetFrame,
    firstGrid: seekWithPh.firstGrid,
    lastGrid: seekWithPh.lastGrid,
    candidateIndex: seekWithPh.candidateIndex,
    alternativeUsed: seekWithPh.alternativeUsed,
    clientX: geom.clientX,
    pixelsPerFlick: geom.pixelsPerFlick,
    playheadBefore: phResult.phN,
    grid: grid
  };
}

// Test-friendly wrapper — validates raw string inputs, then delegates to computeDispatchCore.
// Production IIFE calls computeDispatchCore directly (after its own string parsing).
// Both paths share the same dispatch seam (onDispatch adapter).
function runDispatchPipeline(csStr, ceStr, grid, phStr, rect, onDispatch) {
  var temporal = validateTemporalAttrs(csStr, ceStr);
  if (temporal.error) return { error: temporal.error, stage: 'temporal' };
  return computeDispatchCore(temporal.csN, temporal.ceN, grid, phStr, rect, onDispatch);
}

// Rate-aware pipeline — validates rate via validateRate(fpsNum, fpsDen) before delegating
// to computeDispatchCore. This is the SINGLE shared pipeline used by BOTH production IIFE
// and tests: production passes real fpsNum/fpsDen from project.json; tests pass supported
// and unsupported rates to verify the contract. Never throws — all errors are structured.
// Returns { ok, ...result } on success or { error, stage } on failure (stage='rate' for
// unsupported rate, plus all stages from computeDispatchCore).
function runDispatchPipelineWithRate(csStr, ceStr, fpsNum, fpsDen, phStr, rect, onDispatch) {
  var rateCheck = validateRate(fpsNum, fpsDen);
  if (rateCheck.error) return { error: rateCheck.error, fpsNum: fpsNum, fpsDen: fpsDen, stage: 'rate' };
  return runDispatchPipeline(csStr, ceStr, rateCheck.grid, phStr, rect, onDispatch);
}

// Conditional export for Node.js require() — allows tests to import these functions
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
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
  };
}
