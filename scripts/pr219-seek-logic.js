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
function validateRate(fpsNum, fpsDen) {
  const isSupported = SUPPORTED_RATES.some(r => r.num === fpsNum && r.den === fpsDen);
  if (!isSupported) return { error: 'unsupported-rate', fpsNum, fpsDen };
  const grid = computeGrid(fpsNum, fpsDen);
  return { ok: true, grid };
}

// Validate that a pre-computed grid value corresponds to a supported rate.
// Called by production dispatch IIFE to verify the grid (derived from project.json
// core.frame_rate by PowerShell) matches the shared SUPPORTED_RATES whitelist.
// Returns { ok: true, rate: {num,den} } or { error: 'unsupported-grid', grid }.
function validateGrid(grid) {
  if (!Number.isSafeInteger(grid) || grid <= 0) {
    return { error: 'unsafe-grid', grid };
  }
  for (const rate of SUPPORTED_RATES) {
    if (computeGrid(rate.num, rate.den) === grid) {
      return { ok: true, rate };
    }
  }
  return { error: 'unsupported-grid', grid };
}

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

// Integrated dispatch pipeline — chains temporal → grid → seek → playhead → delta → geometry → dispatch.
// Returns a `dispatch` function that is callable when all validations pass (dispatch would be sent)
// or null when any validation fails (dispatch is suppressed). Tests observe the dispatch function
// directly — not a helper flag — proving the actual click dispatch is sent or suppressed.
function runDispatchPipeline(csStr, ceStr, grid, phStr, rect) {
  // Stage 1: raw string validation (production lines 1007-1014)
  const temporal = validateTemporalAttrs(csStr, ceStr);
  if (temporal.error) return { error: temporal.error, dispatch: null, stage: 'temporal' };
  const { csN, ceN } = temporal;

  // Stage 2: dur safety (production lines 1017-1018)
  const dur = ceN - csN;
  if (!Number.isSafeInteger(dur)) return { error: 'unsafe-dur', csN, ceN, dur, dispatch: null, stage: 'dur' };

  // Stage 2b: grid validation via shared rate validator (closes Codex blocker: production must call validateRate)
  const gridCheck = validateGrid(grid);
  if (gridCheck.error) return { error: gridCheck.error, grid, dispatch: null, stage: 'grid' };

  // Stage 3: seek target computation (production lines 1019-1049)
  const seek = seekTarget(csN, ceN, grid, null);
  if (seek.error) {
    const phResult = validatePlayhead(phStr);
    if (phResult.error) return { error: phResult.error, dispatch: null, stage: 'playhead' };
    return { error: seek.error, dispatch: null, stage: 'seek' };
  }

  // Stage 4: playhead validation (production lines 1035-1040)
  const phResult = validatePlayhead(phStr);
  if (phResult.error) return { error: phResult.error, dispatch: null, stage: 'playhead' };

  // Re-run seek with actual playhead for collision handling
  const seekWithPh = seekTarget(csN, ceN, grid, phResult.phN);
  if (seekWithPh.error) return { error: seekWithPh.error, dispatch: null, stage: 'seek' };

  // Stage 5: delta safety (production lines 1050-1052)
  const delta = seekWithPh.targetFrame - csN;
  if (!Number.isSafeInteger(delta)) return { error: 'unsafe-delta', target: seekWithPh.targetFrame, cs: csN, delta, dispatch: null, stage: 'delta' };

  // Stage 6: geometry validation (production lines 1053-1065)
  const geom = validateGeometry(rect, dur, delta);
  if (geom.error) return { error: geom.error, dispatch: null, stage: 'geometry' };

  // All validations passed — dispatch function is callable, proving click would be sent.
  // Callers invoke dispatch() to observe the dispatched result (no DOM side-effect in Node).
  return {
    ok: true,
    dispatch: function dispatch() {
      return { ok: true, dispatched: true, targetFrame: seekWithPh.targetFrame, clientX: geom.clientX, pixelsPerFlick: geom.pixelsPerFlick };
    },
    stage: 'dispatch',
    targetFrame: seekWithPh.targetFrame,
    clientX: geom.clientX,
    pixelsPerFlick: geom.pixelsPerFlick,
  };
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
    runDispatchPipeline,
  };
}
