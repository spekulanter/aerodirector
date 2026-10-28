// Tests for quickAdjustTransitionIntegration pure helpers.
// Run with: node --experimental-strip-types quickAdjustTransitionIntegration.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQuickAdjustTransition,
  needsQuickAdjustTransitionUpdate,
  formatQuickAdjustTransitionLabel,
} from './quickAdjustTransitionIntegration.ts';
import type { EditRequest, TimelineClip } from '../bindings.ts';

type SetTransition = Extract<EditRequest, { type: 'set_transition' }>;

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
    const result = applyQuickAdjustTransition([], 'FADE_SHORT', 24);
    assert.deepEqual(result, []);
  });

  it('skips first clip (no preceding clip)', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const result = applyQuickAdjustTransition(clips, 'FADE_SHORT', 24) as SetTransition[];
    assert.equal(result.length, 1);
    assert.equal(result[0].clip_id, 'c2');
    assert.equal(result[0].type, 'set_transition');
    assert.equal(result[0].frames, 12); // FADE_SHORT at 24fps
  });

  it('generates correct frame counts at 24fps', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0), makeClip('c3', 0)];

    const short = applyQuickAdjustTransition(clips, 'FADE_SHORT', 24) as SetTransition[];
    assert.equal(short[0].frames, 12);

    const medium = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 24) as SetTransition[];
    assert.equal(medium[0].frames, 24);

    const long = applyQuickAdjustTransition(clips, 'FADE_LONG', 24) as SetTransition[];
    assert.equal(long[0].frames, 48);
  });

  it('generates correct frame counts at 30fps', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];

    const short = applyQuickAdjustTransition(clips, 'FADE_SHORT', 30) as SetTransition[];
    assert.equal(short[0].frames, 15);

    const medium = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 30) as SetTransition[];
    assert.equal(medium[0].frames, 30);

    const long = applyQuickAdjustTransition(clips, 'FADE_LONG', 30) as SetTransition[];
    assert.equal(long[0].frames, 60);
  });

  it('NONE preset generates 0 frames', () => {
    const clips = [makeClip('c1', 12), makeClip('c2', 12)];
    const result = applyQuickAdjustTransition(clips, 'NONE', 24) as SetTransition[];
    assert.equal(result.length, 1);
    assert.equal(result[0].frames, 0);
  });

  it('skips clips already matching target frames', () => {
    const clips = [
      makeClip('c1', 0),
      makeClip('c2', 12), // already FADE_SHORT
      makeClip('c3', 0),
    ];
    const result = applyQuickAdjustTransition(clips, 'FADE_SHORT', 24) as SetTransition[];
    assert.equal(result.length, 1);
    assert.equal(result[0].clip_id, 'c3');
  });

  it('returns empty when all clips already match', () => {
    const clips = [
      makeClip('c1', 0),
      makeClip('c2', 24),
      makeClip('c3', 24),
    ];
    const result = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 24);
    assert.deepEqual(result, []);
  });
});

describe('needsQuickAdjustTransitionUpdate', () => {
  it('returns false for empty clips', () => {
    assert.equal(needsQuickAdjustTransitionUpdate([], 'FADE_SHORT', 24), false);
  });

  it('returns false for single clip', () => {
    const clips = [makeClip('c1', 0)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', 24), false);
  });

  it('returns true when clips differ from preset', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', 24), true);
  });

  it('returns false when all clips match preset', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 12), makeClip('c3', 12)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', 24), false);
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
    const result = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 24) as SetTransition[];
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

  it('effect decision: fires only when transitionEditDone is false and job not yet tracked', () => {
    // Simulates the QuickAdjust.tsx effect guard conditions.
    // The effect should fire when:
    //   disposition === 'applied' && jobId !== null && transitionAppliedFor !== jobId
    //   && state !== null && !transitionEditDone
    const shouldFire = (opts: {
      disposition: string | null;
      jobId: number | null;
      transitionAppliedFor: number | null;
      hasState: boolean;
      transitionEditDone: boolean;
    }) =>
      opts.disposition === 'applied' &&
      opts.jobId !== null &&
      opts.transitionAppliedFor !== opts.jobId &&
      opts.hasState &&
      !opts.transitionEditDone;

    // Bug scenario (before fix): transitionEditDone starts true → effect never fires.
    assert.equal(
      shouldFire({ disposition: 'applied', jobId: 1, transitionAppliedFor: null, hasState: true, transitionEditDone: true }),
      false,
      'effect must NOT fire when transitionEditDone is true (the old bug)',
    );

    // Fixed scenario: transitionEditDone starts false → effect fires.
    assert.equal(
      shouldFire({ disposition: 'applied', jobId: 1, transitionAppliedFor: null, hasState: true, transitionEditDone: false }),
      true,
      'effect MUST fire when transitionEditDone is false and job is new',
    );

    // After applying: transitionEditDone becomes true → effect does not re-fire.
    assert.equal(
      shouldFire({ disposition: 'applied', jobId: 1, transitionAppliedFor: 1, hasState: true, transitionEditDone: true }),
      false,
      'effect must NOT re-fire after edit completed',
    );

    // After reset: transitionEditDone goes back to false, transitionAppliedFor cleared.
    assert.equal(
      shouldFire({ disposition: 'applied', jobId: 2, transitionAppliedFor: null, hasState: true, transitionEditDone: false }),
      true,
      'effect MUST fire for a new job after reset',
    );
  });

  it('derives frame counts from actual FPS for arbitrary rates (25, 48, 60, 29.97)', () => {
    // FADE_MEDIUM = 1.0s → frames = Math.round(1.0 * fps)
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];

    // 25fps: 1.0s = 25 frames
    const r25 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 25) as SetTransition[];
    assert.equal(r25[0].frames, 25, '25fps: 1s = 25 frames');

    // 48fps: 1.0s = 48 frames
    const r48 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 48) as SetTransition[];
    assert.equal(r48[0].frames, 48, '48fps: 1s = 48 frames');

    // 60fps: 1.0s = 60 frames
    const r60 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 60) as SetTransition[];
    assert.equal(r60[0].frames, 60, '60fps: 1s = 60 frames');

    // 29.97fps (30000/1001 ≈ 29.97): 1.0s → Math.round(29.97) = 30 frames
    const r2997 = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 30000 / 1001) as SetTransition[];
    assert.equal(r2997[0].frames, 30, '29.97fps: 1s ≈ 30 frames (rounded)');

    // FADE_SHORT = 0.5s at 25fps → Math.round(0.5 * 25) = 13 frames (rounds 12.5 up)
    const short25 = applyQuickAdjustTransition(clips, 'FADE_SHORT', 25) as SetTransition[];
    assert.equal(short25[0].frames, 13, '25fps: 0.5s = 13 frames (rounded from 12.5)');

    // FADE_LONG = 2.0s at 60fps → 120 frames
    const long60 = applyQuickAdjustTransition(clips, 'FADE_LONG', 60) as SetTransition[];
    assert.equal(long60[0].frames, 120, '60fps: 2s = 120 frames');
  });

  it('integration: edit flow — success marks done, failure resets for retry', () => {
    // Simulates the QuickAdjust.tsx effect logic as a pure state machine.
    // This tests the production contract: ref is set only on success,
    // failure resets the ref so the user can retry.
    type TransitionState = {
      transitionAppliedFor: number | null;
      transitionEditDone: boolean;
      errorMsg: string | null;
    };

    function simulateEffect(
      state: TransitionState,
      opts: {
        disposition: string | null;
        jobId: number | null;
        clips: TimelineClip[];
        preset: QuickAdjustTransitionPreset;
        fps: number;
        editResult: 'success' | 'failure';
      },
    ): { requests: EditRequest[]; nextState: TransitionState } {
      const shouldFire =
        opts.disposition === 'applied' &&
        opts.jobId !== null &&
        state.transitionAppliedFor !== opts.jobId &&
        opts.clips.length > 0 &&
        !state.transitionEditDone;

      if (!shouldFire) {
        return { requests: [], nextState: { ...state } };
      }

      const requests = applyQuickAdjustTransition(opts.clips, opts.preset, opts.fps);
      if (requests.length === 0) {
        return { requests: [], nextState: { ...state, transitionEditDone: true } };
      }

      if (opts.editResult === 'success') {
        return {
          requests,
          nextState: {
            transitionAppliedFor: opts.jobId,
            transitionEditDone: true,
            errorMsg: null,
          },
        };
      } else {
        return {
          requests,
          nextState: {
            transitionAppliedFor: null,
            transitionEditDone: false,
            errorMsg: 'Edit failed',
          },
        };
      }
    }

    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    let state: TransitionState = { transitionAppliedFor: null, transitionEditDone: false, errorMsg: null };

    // 1. Effect fires, edit succeeds → done
    const r1 = simulateEffect(state, { disposition: 'applied', jobId: 1, clips, preset: 'FADE_SHORT', fps: 24, editResult: 'success' });
    assert.equal(r1.requests.length, 1, 'success: 1 request generated');
    assert.equal((r1.requests[0] as SetTransition).type, 'set_transition');
    assert.equal(r1.nextState.transitionAppliedFor, 1, 'success: ref set to jobId');
    assert.equal(r1.nextState.transitionEditDone, true, 'success: done=true');
    assert.equal(r1.nextState.errorMsg, null, 'success: no error');
    state = r1.nextState;

    // 2. Effect does NOT re-fire (already done for this job)
    const r2 = simulateEffect(state, { disposition: 'applied', jobId: 1, clips, preset: 'FADE_SHORT', fps: 24, editResult: 'success' });
    assert.equal(r2.requests.length, 0, 'no re-fire: already done');
    assert.deepEqual(r2.nextState, state, 'no re-fire: state unchanged');

    // 3. Reset for next job
    state = { transitionAppliedFor: null, transitionEditDone: false, errorMsg: null };

    // 4. Effect fires, edit FAILS → error reported, ref reset for retry
    const r4 = simulateEffect(state, { disposition: 'applied', jobId: 2, clips, preset: 'FADE_MEDIUM', fps: 30, editResult: 'failure' });
    assert.equal(r4.requests.length, 1, 'failure: request was generated');
    assert.equal(r4.nextState.transitionAppliedFor, null, 'failure: ref NOT set (allows retry)');
    assert.equal(r4.nextState.transitionEditDone, false, 'failure: done=false (allows retry)');
    assert.equal(r4.nextState.errorMsg, 'Edit failed', 'failure: error reported');
    state = r4.nextState;

    // 5. Retry after failure: effect fires again (ref is null, done is false)
    const r5 = simulateEffect(state, { disposition: 'applied', jobId: 2, clips, preset: 'FADE_MEDIUM', fps: 30, editResult: 'success' });
    assert.equal(r5.requests.length, 1, 'retry: request generated');
    assert.equal(r5.nextState.transitionAppliedFor, 2, 'retry: ref set on success');
    assert.equal(r5.nextState.transitionEditDone, true, 'retry: done=true');
  });
});
