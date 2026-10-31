import { buildSchedule, locate, scheduleDuration, sourceTimeAt, FLICKS_PER_SECOND as F } from './liveSchedule.ts';

const FR = F / 30;
const clip = (id: string, start: number, dur: number, tr = 0, speed = 100) => ({
  clip_id: id, media_id: 'm', sequence_start: start * F, duration: dur * F,
  source_in: { num: '3', den: '1' }, speed_pct: speed, transition_in_frames: tr, transition_kind: 'fade' as const,
});
const s = buildSchedule([clip('a', 0, 4), clip('b', 4, 4, 15), clip('c', 8, 2)], FR);
if (scheduleDuration(s) !== 9.5 * F) throw new Error('duration shortened by the half-second overlap');
if (s[1].start !== 3.5 * F) throw new Error('b starts at 3.5 s on the video clock');
if (s[2].start !== 7.5 * F) throw new Error('c starts after b');
const l = locate(s, 3.75 * F)!;
if (l.current.clipId !== 'b' || !l.blend || l.blend.outgoing.clipId !== 'a') throw new Error('blend between a and b');
if (Math.abs(l.blend.progress - 0.5) > 1e-9) throw new Error('half way through the blend');
if (locate(s, 5 * F)!.blend !== null) throw new Error('no blend mid clip');
if (locate(s, 7.5 * F)!.current.clipId !== 'c') throw new Error('hard cut to c');
if (locate([], 0) !== null) throw new Error('empty schedule');
const fast = buildSchedule([clip('a', 0, 4, 0, 200)], FR)[0];
if (sourceTimeAt(fast, 1 * F) !== 5) throw new Error('double speed advances the source twice as fast');
console.log('liveSchedule ok');
