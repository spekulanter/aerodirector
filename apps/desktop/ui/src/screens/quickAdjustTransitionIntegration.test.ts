// Tests for quickAdjustTransitionIntegration pure helpers.
// Run with: node --experimental-strip-types quickAdjustTransitionIntegration.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQuickAdjustTransition,
  computeTransitionAction,
  computeTransitionFrames,
  needsQuickAdjustTransitionUpdate,
  formatQuickAdjustTransitionLabel,
  parseFrameRate,
} from './quickAdjustTransitionIntegration.ts';
import type { EditRequest, TimelineClip } from '../bindings.ts';
import type { RationalRate } from './quickAdjustTransitionIntegration.ts';

type SetTransition = Extract<EditRequest, { type: 'set_transition' }>;

// Helper: create a RationalRate from a simple fps number (for test convenience).
function rate(fps: number): RationalRate {
  return { num: fps, den: 1 };
}
// Rational rate for 29.97fps (NTSC).
const NTSC: RationalRate = { num: 30000, den: 1001 };

function makeClip(clipId: string, transitionFrames = 0): TimelineClip {
  return {
    clip_id: clipId,
    media_id: `media-${clipId}`,
    sequence_start: 0,
    duration: 100,
    source_in: { num: '0', den: '1' },
    source_out: { num: '100', den: '1' },
    transition_in_frames: transitionFrames,
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  };
}

describe('applyQuickAdjustTransition', () => {
  it('returns empty array for empty clips', () => {
    const result = applyQuickAdjustTransition([], 'FADE_SHORT', rate(24));
    assert.deepEqual(result, []);
  });

  it('skips first clip (no preceding clip)', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const result = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(24)) as SetTransition[];
    assert.equal(result.length, 1);
    assert.equal(result[0].clip_id, 'c2');
    assert.equal(result[0].type, 'set_transition');
    assert.equal(result[0].frames, 12); // FADE_SHORT at 24fps
  });

  it('generates correct frame counts at 24fps', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0), makeClip('c3', 0)];

    const short = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(24)) as SetTransition[];
    assert.equal(short[0].frames, 12);

    const medium = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(24)) as SetTransition[];
    assert.equal(medium[0].frames, 24);

    const long = applyQuickAdjustTransition(clips, 'FADE_LONG', rate(24)) as SetTransition[];
    assert.equal(long[0].frames, 48);
  });

  it('generates correct frame counts at 30fps', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];

    const short = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(30)) as SetTransition[];
    assert.equal(short[0].frames, 15);

    const medium = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(30)) as SetTransition[];
    assert.equal(medium[0].frames, 30);

    const long = applyQuickAdjustTransition(clips, 'FADE_LONG', rate(30)) as SetTransition[];
    assert.equal(long[0].frames, 60);
  });

  it('NONE preset generates 0 frames', () => {
    const clips = [makeClip('c1', 12), makeClip('c2', 12)];
    const result = applyQuickAdjustTransition(clips, 'NONE', rate(24)) as SetTransition[];
    assert.equal(result.length, 1);
    assert.equal(result[0].frames, 0);
  });

  it('skips clips already matching target frames', () => {
    const clips = [
      makeClip('c1', 0),
      makeClip('c2', 12), // already FADE_SHORT
      makeClip('c3', 0),
    ];
    const result = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(24)) as SetTransition[];
    assert.equal(result.length, 1);
    assert.equal(result[0].clip_id, 'c3');
  });

  it('returns empty when all clips already match', () => {
    const clips = [
      makeClip('c1', 0),
      makeClip('c2', 24),
      makeClip('c3', 24),
    ];
    const result = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(24));
    assert.deepEqual(result, []);
  });
});

describe('needsQuickAdjustTransitionUpdate', () => {
  it('returns false for empty clips', () => {
    assert.equal(needsQuickAdjustTransitionUpdate([], 'FADE_SHORT', rate(24)), false);
  });

  it('returns false for single clip', () => {
    const clips = [makeClip('c1', 0)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', rate(24)), false);
  });

  it('returns true when clips differ from preset', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', rate(24)), true);
  });

  it('returns false when all clips match preset', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 12), makeClip('c3', 12)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', rate(24)), false);
  });
});

describe('formatQuickAdjustTransitionLabel', () => {
  it('formats NONE', () => {
    assert.equal(formatQuickAdjustTransitionLabel('NONE'), 'No transition');
  });

  it('formats FADE_SHORT', () => {
    assert.equal(formatQuickAdjustTransitionLabel('FADE_SHORT'), 'Short fade (0.5s)');
  });

  it('formats FADE_MEDIUM', () => {
    assert.equal(formatQuickAdjustTransitionLabel('FADE_MEDIUM'), 'Medium fade (1s)');
  });

  it('formats FADE_LONG', () => {
    assert.equal(formatQuickAdjustTransitionLabel('FADE_LONG'), 'Long fade (2s)');
  });
});

describe('edit API contract', () => {
  it('generates set_transition requests with correct shape {type, clip_id, frames}', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0), makeClip('c3', 0)];
    const result = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(24)) as SetTransition[];
    assert.equal(result.length, 2);
    for (const req of result) {
      assert.equal(req.type, 'set_transition');
      assert.equal(typeof req.clip_id, 'string');
      assert.equal(typeof req.frames, 'number');
      assert.equal(req.frames, 24);
    }
    assert.equal(result[0].clip_id, 'c2');
    assert.equal(result[1].clip_id, 'c3');
  });

  it('computeTransitionAction: fires only when all guards pass', () => {
    // Exercises the PRODUCTION computeTransitionAction function.
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const r24 = rate(24);

    // Bug scenario (before fix): transitionEditDone starts true → effect never fires.
    const bug = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: true, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(bug.kind, 'skip', 'must NOT fire when transitionEditDone is true (the old bug)');

    // Fixed scenario: transitionEditDone starts false → effect fires.
    const fixed = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(fixed.kind, 'apply', 'MUST fire when transitionEditDone is false and job is new');

    // After applying: transitionEditDone becomes true → effect does not re-fire.
    const done = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: 1,
      transitionEditDone: true, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(done.kind, 'skip', 'must NOT re-fire after edit completed');

    // After reset: transitionEditDone goes back to false, transitionAppliedFor cleared.
    const reset = computeTransitionAction({
      disposition: 'applied', jobId: 2, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(reset.kind, 'apply', 'MUST fire for a new job after reset');
  });

  it('derives frame counts from actual FPS for arbitrary rates (25, 48, 60, 29.97)', () => {
    // FADE_MEDIUM = 1.0s → frames = Math.round(1.0 * num / den)
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];

    // 25fps: 1.0s = 25 frames
    const r25 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(25)) as SetTransition[];
    assert.equal(r25[0].frames, 25, '25fps: 1s = 25 frames');

    // 48fps: 1.0s = 48 frames
    const r48 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(48)) as SetTransition[];
    assert.equal(r48[0].frames, 48, '48fps: 1s = 48 frames');

    // 60fps: 1.0s = 60 frames
    const r60 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(60)) as SetTransition[];
    assert.equal(r60[0].frames, 60, '60fps: 1s = 60 frames');

    // 29.97fps (30000/1001): exact rational → Math.round(1.0 * 30000 / 1001) = 30 frames
    const r2997 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', NTSC) as SetTransition[];
    assert.equal(r2997[0].frames, 30, '29.97fps: 1s ≈ 30 frames (exact rational)');

    // FADE_SHORT = 0.5s at 25fps → Math.round(0.5 * 25 / 1) = 13 frames (rounds 12.5 up)
    const short25 = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(25)) as SetTransition[];
    assert.equal(short25[0].frames, 13, '25fps: 0.5s = 13 frames (rounded from 12.5)');

    // FADE_LONG = 2.0s at 60fps → 120 frames
    const long60 = applyQuickAdjustTransition(clips, 'FADE_LONG', rate(60)) as SetTransition[];
    assert.equal(long60[0].frames, 120, '60fps: 2s = 120 frames');
  });

  it('integration: computeTransitionAction — in-flight guard, success, failure, retry, reset-safety', () => {
    // Exercises the PRODUCTION computeTransitionAction function (not a copy).
    // Verifies: in-flight guard prevents duplicates, success marks done,
    // failure resets for retry, reset-safety via generation counter.
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const r24 = rate(24);

    // 1. Fresh state, applied job → should apply
    const a1 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(a1.kind, 'apply', 'fresh state: should apply');
    assert.equal((a1 as any).requests.length, 1, 'apply: 1 request');

    // 2. In-flight guard: while edit is pending, should skip
    const a2 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: true,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(a2.kind, 'skip', 'in-flight: should skip');

    // 3. After success: appliedFor set, done=true → should skip
    const a3 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: 1,
      transitionEditDone: true, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(a3.kind, 'skip', 'after success: should skip');

    // 4. After failure: appliedFor=null, done=false → should apply again (retry)
    const a4 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(a4.kind, 'apply', 'after failure: should apply (retry)');

    // 5. NONE preset with all clips matching → mark-done
    const matchingClips = [makeClip('c1', 0), makeClip('c2', 0)];
    const a5 = computeTransitionAction({
      disposition: 'applied', jobId: 2, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips: matchingClips, preset: 'NONE', rate: r24,
    });
    assert.equal(a5.kind, 'mark-done', 'NONE preset: mark-done');

    // 6. Not applied → skip
    const a6 = computeTransitionAction({
      disposition: 'running', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(a6.kind, 'skip', 'not applied: skip');

    // 7. Null clips → skip
    const a7 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: null,
      transitionEditDone: false, transitionEditInFlight: false,
      transitionFailed: false,
      clips: null, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(a7.kind, 'skip', 'null clips: skip');
  });

  it('parseFrameRate: parses FrameRate strings to rational {num, den}', () => {
    // Standard rates
    const r24 = parseFrameRate('24/1');
    assert.deepEqual(r24, { num: 24, den: 1 });

    const r30 = parseFrameRate('30/1');
    assert.deepEqual(r30, { num: 30, den: 1 });

    // NTSC rates
    const r2997 = parseFrameRate('30000/1001');
    assert.deepEqual(r2997, { num: 30000, den: 1001 });

    const r23976 = parseFrameRate('24000/1001');
    assert.deepEqual(r23976, { num: 24000, den: 1001 });

    // Null/undefined
    assert.equal(parseFrameRate(null), null);
    assert.equal(parseFrameRate(undefined), null);

    // Malformed
    assert.equal(parseFrameRate('' as any), null);
    assert.equal(parseFrameRate('abc' as any), null);
    assert.equal(parseFrameRate('24' as any), null);
    assert.equal(parseFrameRate('24/' as any), null);
    assert.equal(parseFrameRate('/1' as any), null);
    assert.equal(parseFrameRate('0/1' as any), null);
    assert.equal(parseFrameRate('24/0' as any), null);

    // Leading zeros rejected
    assert.equal(parseFrameRate('024/1' as any), null);
    assert.equal(parseFrameRate('24/01' as any), null);

    // Unsafe integers rejected (> Number.MAX_SAFE_INTEGER = 2^53-1 = 9007199254740991)
    assert.equal(parseFrameRate('9007199254740992/1' as any), null);
    assert.equal(parseFrameRate('1/9007199254740992' as any), null);

    // Non-integer (decimal point in string)
    assert.equal(parseFrameRate('24.5/1' as any), null);
    assert.equal(parseFrameRate('24/1.5' as any), null);

    // Partial match with trailing chars
    assert.equal(parseFrameRate('24x/1' as any), null);
    assert.equal(parseFrameRate('24/1x' as any), null);
    assert.equal(parseFrameRate('24 /1' as any), null);
  });

  it('BigInt half-up rounding at half-frame boundaries', () => {
    // FADE_SHORT = 1/2s. At 25fps: 0.5 * 25 = 12.5 → half-up rounds to 13.
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const half25 = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(25)) as SetTransition[];
    assert.equal(half25[0].frames, 13, '0.5s at 25fps = 12.5 → half-up = 13');

    // FADE_SHORT at 3fps: 0.5 * 3 = 1.5 → half-up rounds to 2.
    const half3 = applyQuickAdjustTransition(clips, 'FADE_SHORT', rate(3)) as SetTransition[];
    assert.equal(half3[0].frames, 2, '0.5s at 3fps = 1.5 → half-up = 2');

    // FADE_MEDIUM at 3fps: 1.0 * 3 = 3.0 → exact, no rounding needed.
    const exact3 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', rate(3)) as SetTransition[];
    assert.equal(exact3[0].frames, 3, '1.0s at 3fps = 3 (exact)');

    // NTSC 30000/1001 at FADE_MEDIUM: (1 * 30000) / (1 * 1001) = 29.970... → rounds to 30.
    const ntsc = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', NTSC) as SetTransition[];
    assert.equal(ntsc[0].frames, 30, 'NTSC 30000/1001 at 1s = 29.97 → rounds to 30');

    // Large safe integer rate: 1000000/1 at FADE_SHORT: 0.5 * 1000000 = 500000 (exact).
    const large = applyQuickAdjustTransition(clips, 'FADE_SHORT', { num: 1000000, den: 1 }) as SetTransition[];
    assert.equal(large[0].frames, 500000, 'large safe rate: 0.5s at 1000000fps = 500000 (exact)');
  });

  it('async integration: pending → reset → new job → old settles → exactly one new request', () => {
    // Simulates the full async lifecycle using computeTransitionAction (production fn).
    // Tests: pending request → reset → new applied job → old request settles →
    // exactly one new request generated, no duplicates, stale completion ignored.
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const r24 = rate(24);

    // Track state as the component would.
    let appliedFor: number | null = null;
    let done = false;
    let inFlight = false;
    let failed = false;
    let generation = 0;
    let settledCount = 0;
    let error: string | null = null;
    let editCount = 0;

    // Simulates the component's edit call with async resolution.
    function startEdit(jobId: number, capturedGen: number): Promise<void> {
      inFlight = true;
      editCount++;
      return new Promise<void>((resolve) => {
        // Store the resolver so we can settle it later.
        pendingEdits.push({ jobId, capturedGen, resolve });
      });
    }

    type PendingEdit = { jobId: number; capturedGen: number; resolve: () => void };
    const pendingEdits: PendingEdit[] = [];

    // Simulates the .then() handler with generation check.
    function settleSuccess(edit: PendingEdit, currentGen: number): void {
      if (edit.capturedGen === currentGen) {
        appliedFor = edit.jobId;
        done = true;
        error = null;
      }
      inFlight = false;
      // .finally() increments settledCount (triggers re-render, NOT generation).
      settledCount++;
      edit.resolve();
    }

    function settleFailure(edit: PendingEdit, currentGen: number, msg: string): void {
      if (edit.capturedGen === currentGen) {
        appliedFor = null;
        error = msg;
        failed = true; // Prevents auto-retry.
      }
      inFlight = false;
      settledCount++;
      edit.resolve();
    }

    function reset(): void {
      appliedFor = null;
      done = false;
      failed = false;
      error = null;
      // Do NOT clear inFlight — only .finally() does.
      generation++; // Increment generation to invalidate pending edits.
    }

    function tryFire(jobId: number | null, disposition: string | null): EditRequest[] {
      const action = computeTransitionAction({
        disposition, jobId, transitionAppliedFor: appliedFor,
        transitionEditDone: done, transitionEditInFlight: inFlight,
        transitionFailed: failed,
        clips, preset: 'FADE_SHORT', rate: r24,
      });
      if (action.kind === 'apply') {
        void startEdit(jobId!, generation);
        return (action as any).requests;
      }
      if (action.kind === 'mark-done') {
        done = true;
      }
      return [];
    }

    // === Scenario: pending → reset → new job → old settles → one new request ===

    // Step 1: Job 1 applied → effect fires → edit starts (pending).
    const reqs1 = tryFire(1, 'applied');
    assert.equal(reqs1.length, 1, 'job 1: 1 request generated');
    assert.equal(inFlight, true, 'job 1: in-flight=true');
    assert.equal(editCount, 1, 'job 1: 1 edit started');
    const edit1 = pendingEdits[0];
    assert.equal(edit1.capturedGen, 0, 'job 1: captured gen=0');

    // Step 2: User resets while edit is pending.
    reset();
    assert.equal(inFlight, true, 'reset: in-flight still true (not cleared by reset)');
    assert.equal(generation, 1, 'reset: gen incremented to 1');
    assert.equal(appliedFor, null, 'reset: appliedFor cleared');
    assert.equal(done, false, 'reset: done cleared');

    // Step 3: New job 2 applied → effect tries to fire → in-flight=true → skips.
    const reqs2 = tryFire(2, 'applied');
    assert.equal(reqs2.length, 0, 'job 2 while pending: no request (in-flight guard)');
    assert.equal(editCount, 1, 'job 2 while pending: no new edit started');

    // Step 4: Old edit settles (success) → .then() sees stale gen → skips.
    settleSuccess(edit1, generation); // generation is 1, captured was 0 → stale
    assert.equal(appliedFor, null, 'old settle: appliedFor still null (stale gen)');
    assert.equal(done, false, 'old settle: done still false (stale gen)');
    assert.equal(inFlight, false, 'old settle: in-flight cleared by .finally()');
    assert.equal(settledCount, 1, 'old settle: settledCount incremented by .finally()');
    assert.equal(generation, 1, 'old settle: generation NOT bumped (no auto-retry)');

    // Step 5: Effect re-fires (settledCount changed) → in-flight=false → fires for job 2.
    const reqs3 = tryFire(2, 'applied');
    assert.equal(reqs3.length, 1, 'job 2 after old settle: 1 request generated');
    assert.equal(editCount, 2, 'job 2 after old settle: 2nd edit started');
    assert.equal(inFlight, true, 'job 2: in-flight=true');
    const edit2 = pendingEdits[1];
    assert.equal(edit2.capturedGen, 1, 'job 2: captured gen=1 (generation not bumped by .finally())');
    assert.equal(edit2.jobId, 2, 'job 2: correct jobId');

    // Step 6: Job 2 edit succeeds → marks done.
    settleSuccess(edit2, generation); // generation is 1, captured was 1 → fresh
    assert.equal(appliedFor, 2, 'job 2 success: appliedFor=2');
    assert.equal(done, true, 'job 2 success: done=true');
    assert.equal(error, null, 'job 2 success: no error');

    // Step 7: No duplicate — effect skips because done=true.
    const reqs4 = tryFire(2, 'applied');
    assert.equal(reqs4.length, 0, 'no duplicate: done=true prevents re-fire');
    assert.equal(editCount, 2, 'no duplicate: still only 2 edits total');
  });

  it('async integration: rejection → no auto-retry → explicit retry → success', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const r24 = rate(24);

    let appliedFor: number | null = null;
    let done = false;
    let inFlight = false;
    let failed = false;
    let generation = 0;
    let settledCount = 0;
    let error: string | null = null;

    // Step 1: Job applied → effect fires → edit fails.
    const action1 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: appliedFor,
      transitionEditDone: done, transitionEditInFlight: inFlight,
      transitionFailed: failed,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(action1.kind, 'apply', 'initial: should apply');
    inFlight = true;
    const capturedGen1 = generation;

    // Edit fails → .catch() runs → sets failed=true.
    if (capturedGen1 === generation) {
      appliedFor = null;
      error = 'Edit failed';
      failed = true; // Prevents auto-retry.
    }
    inFlight = false;
    settledCount++; // .finally() increments settledCount (NOT generation).

    assert.equal(appliedFor, null, 'failure: appliedFor null');
    assert.equal(error, 'Edit failed', 'failure: error set');
    assert.equal(failed, true, 'failure: failed=true');
    assert.equal(done, false, 'failure: done=false');

    // Step 2: .finally() triggers re-render → effect re-fires → sees failed=true → SKIPS.
    const actionRetry = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: appliedFor,
      transitionEditDone: done, transitionEditInFlight: inFlight,
      transitionFailed: failed,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(actionRetry.kind, 'skip', 'after rejection: NO auto-retry (failed=true)');

    // Step 3: User clicks "Retry transition" → clears failed, bumps generation.
    failed = false;
    error = null;
    generation++;

    // Step 4: Effect re-fires (gen changed) → fires again.
    const action2 = computeTransitionAction({
      disposition: 'applied', jobId: 1, transitionAppliedFor: appliedFor,
      transitionEditDone: done, transitionEditInFlight: inFlight,
      transitionFailed: failed,
      clips, preset: 'FADE_SHORT', rate: r24,
    });
    assert.equal(action2.kind, 'apply', 'retry: should apply again');
    inFlight = true;
    const capturedGen2 = generation;

    // Edit succeeds → .then() runs.
    if (capturedGen2 === generation) {
      appliedFor = 1;
      done = true;
      error = null;
    }
    inFlight = false;
    settledCount++;

    assert.equal(appliedFor, 1, 'retry success: appliedFor=1');
    assert.equal(done, true, 'retry success: done=true');
    assert.equal(failed, false, 'retry success: failed=false');
    assert.equal(error, null, 'retry success: no error');
  });

  it('computeTransitionFrames: returns null for out-of-range results', () => {
    // Normal rates should return valid numbers.
    assert.equal(computeTransitionFrames('FADE_MEDIUM', { num: 24, den: 1 }), 24);
    assert.equal(computeTransitionFrames('FADE_MEDIUM', { num: 30000, den: 1001 }), 30);

    // Zero/negative rate → 0 (valid, not null).
    assert.equal(computeTransitionFrames('FADE_MEDIUM', { num: 0, den: 1 }), 0);
    assert.equal(computeTransitionFrames('FADE_MEDIUM', { num: -1, den: 1 }), 0);

    // Extremely large rate that would overflow MAX_SAFE_INTEGER.
    // FADE_LONG = 2/1s. rate = MAX_SAFE_INTEGER/1.
    // frames = 2 * MAX_SAFE_INTEGER → exceeds MAX_SAFE_INTEGER → null.
    const maxSafe = Number.MAX_SAFE_INTEGER;
    const overflow = computeTransitionFrames('FADE_LONG', { num: maxSafe, den: 1 });
    assert.equal(overflow, null, 'FADE_LONG at MAX_SAFE_INTEGER fps → null (overflow)');

    // Just under the limit should still work.
    // FADE_SHORT = 1/2s. rate = MAX_SAFE_INTEGER/1.
    // BigInt half-up: floor((2 * 1 * MAX_SAFE + 2) / (2 * 2 * 1)) = floor((2*MAX_SAFE+2)/4)
    // = 4503599627370496 (half-up rounds 0.5 up, unlike Math.floor on float).
    const underLimit = computeTransitionFrames('FADE_SHORT', { num: maxSafe, den: 1 });
    assert.equal(underLimit, 4503599627370496, 'FADE_SHORT at MAX_SAFE_INTEGER fps → within range (BigInt half-up)');
  });
});
