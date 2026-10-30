// Focused checks for the Source Monitor preview/transport model: proxy-first
// native preview with original-path fallback, labeled placeholders for demo
// mode / missing media, clamped integer stepping, presentation-only video
// time mapping, and the exact-rational append request staying byte-identical.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/sourceMonitorPreview.test.ts
import {
  clampFrame,
  frameFromVideoTime,
  frameToVideoTime,
  resolveSourcePreview,
  shouldLoopByVideoTime,
  shouldLoopToStart,
  sourceAppendRequest,
  sourceReplaceRequest,
  stepFrame,
} from './sourceMonitorPreview.ts';
import { frameToExactTime } from '../api/time.ts';
import type { Rational } from '../api/time.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const RATE_2997: Rational = { num: 30000n, den: 1001n };
const RATE_24: Rational = { num: 24n, den: 1n };
const passthrough = (p: string) => `converted:${p}`;

// Native: proxy preferred, both paths converted through the host converter.
const withProxy = resolveSourcePreview(
  'native',
  { original_path: 'C:/footage/a.MOV', proxy_path: 'C:/footage/a_proxy.mp4' },
  passthrough,
);
assert(
  withProxy.kind === 'video' &&
    withProxy.via === 'proxy' &&
    withProxy.src === 'converted:C:/footage/a_proxy.mp4',
  'native prefers proxy path',
);

// Native without a proxy falls back to the original path (read-only preview).
const originalOnly = resolveSourcePreview(
  'native',
  { original_path: 'C:/footage/b.MOV', proxy_path: null },
  passthrough,
);
assert(
  originalOnly.kind === 'video' &&
    originalOnly.via === 'original' &&
    originalOnly.src === 'converted:C:/footage/b.MOV',
  'native falls back to original path',
);

// Browser demo mode never touches paths: labeled placeholder.
const demo = resolveSourcePreview(
  'demo',
  { original_path: 'C:/footage/a.MOV', proxy_path: 'C:/footage/a_proxy.mp4' },
  passthrough,
);
assert(demo.kind === 'placeholder' && demo.label.length > 0, 'demo mode shows placeholder');

// Missing media, or media with no paths at all, show labeled placeholders.
const noMedia = resolveSourcePreview('native', null, passthrough);
assert(noMedia.kind === 'placeholder' && noMedia.label.length > 0, 'no media shows placeholder');
const noPaths = resolveSourcePreview(
  'native',
  { original_path: '', proxy_path: null },
  passthrough,
);
assert(noPaths.kind === 'placeholder' && noPaths.label.length > 0, 'empty path shows placeholder');

// Frame bounds are clamped to [0, frameCount - 1].
assert(clampFrame(-5, 10) === 0, 'negative clamps to 0');
assert(clampFrame(99, 10) === 9, 'past-end clamps to last frame');
assert(clampFrame(4, 10) === 4, 'in-range passes through');
assert(clampFrame(0, 0) === 0, 'empty media clamps to 0');
assert(stepFrame(0, -1, 10) === 0, 'step back at head stays at 0');
assert(stepFrame(9, 1, 10) === 9, 'step forward at tail stays at last frame');
assert(stepFrame(5, 1, 10) === 6, 'step forward advances one frame');
assert(stepFrame(5, -1, 10) === 4, 'step back retreats one frame');

// Video currentTime is presentation-only: frame <-> seconds round trip.
assert(frameToVideoTime(0, RATE_2997) === 0, 'frame 0 is second 0');
assert(Math.abs(frameToVideoTime(30, RATE_2997) - 30 * 1001 / 30000) < 1e-12, '29.97 frame 30 seek seconds');
assert(frameFromVideoTime(0, RATE_2997, 100) === 0, 'second 0 maps to frame 0');
assert(
  frameFromVideoTime(frameToVideoTime(42, RATE_2997), RATE_2997, 100) === 42,
  '29.97 frame <-> seconds round trip',
);
assert(
  frameFromVideoTime(frameToVideoTime(17, RATE_24), RATE_24, 100) === 17,
  '24 fps frame <-> seconds round trip',
);
assert(frameFromVideoTime(Number.NaN, RATE_24, 100) === 0, 'NaN time maps to frame 0');
assert(frameFromVideoTime(-1, RATE_24, 100) === 0, 'negative time maps to frame 0');
assert(frameFromVideoTime(99999, RATE_24, 10) === 9, 'time past end clamps to last frame');

// Replace request: only the in mark is sent, as an exact rational.
const replaceReq = sourceReplaceRequest('clp_0000000000000001', 'med_0000000000000002', 5, RATE_2997);
if (replaceReq.type !== 'replace_source') throw new Error('FAILED: replace request type');
assert(replaceReq.clip_id === 'clp_0000000000000001', 'replace clip id');
assert(replaceReq.media_id === 'med_0000000000000002', 'replace media id');
assert(
  JSON.stringify(replaceReq.source_in) === JSON.stringify(frameToExactTime(5n, RATE_2997)),
  'replace source_in is the exact rational of mark-in',
);

// Append request: exact rational encoding, identical to the pre-preview wiring.
const req = sourceAppendRequest(
  'clp_0000000000000001',
  'med_0000000000000002',
  5,
  29,
  RATE_2997,
);
if (req.type !== 'append') throw new Error('FAILED: append request type');
assert(req.clip_id === 'clp_0000000000000001', 'append clip id');
assert(req.media_id === 'med_0000000000000002', 'append media id');
assert(
  JSON.stringify(req.source_in) === JSON.stringify(frameToExactTime(5n, RATE_2997)),
  'source_in is the exact rational of mark-in',
);
assert(
  JSON.stringify(req.source_out) === JSON.stringify(frameToExactTime(30n, RATE_2997)),
  'source_out is the exact rational of mark-out+1',
);
// 5 frames at 30000/1001: in = 5*1001/30000 = 1001/6000, out = 30*1001/30000 = 1001/1000.
assert(req.source_in.num === '1001' && req.source_in.den === '6000', 'source_in exact values');
assert(req.source_out.num === '1001' && req.source_out.den === '1000', 'source_out exact values');

// Loop boundary check: looping disabled never triggers.
assert(!shouldLoopToStart(false, 0, 29, 30), 'looping off: no loop at any frame');
assert(!shouldLoopToStart(false, 10, 20, 25), 'looping off: no loop mid-range');

// Loop boundary check: valid range triggers at or past markOut.
assert(shouldLoopToStart(true, 10, 20, 20), 'loop at markOut triggers');
assert(shouldLoopToStart(true, 10, 20, 25), 'loop past markOut triggers');
assert(shouldLoopToStart(true, 0, 29, 29), 'loop at last frame of range triggers');

// Loop boundary check: before markOut does not trigger.
assert(!shouldLoopToStart(true, 10, 20, 10), 'loop at markIn: no trigger');
assert(!shouldLoopToStart(true, 10, 20, 15), 'loop mid-range: no trigger');
assert(!shouldLoopToStart(true, 10, 20, 19), 'loop one before markOut: no trigger');

// Loop boundary check: inverted range (markIn >= markOut) never triggers.
assert(!shouldLoopToStart(true, 20, 10, 25), 'inverted range: no trigger');
assert(!shouldLoopToStart(true, 10, 10, 10), 'equal marks: no trigger');

// Loop boundary check: edge case at frame 0.
assert(!shouldLoopToStart(true, 0, 0, 0), 'equal marks at 0: no trigger (markIn not < markOut)');

// Time-domain loop boundary check: looping disabled never triggers.
const outTime20 = frameToVideoTime(20, RATE_2997);
assert(!shouldLoopByVideoTime(false, 10, 20, RATE_2997, outTime20), 'time: looping off: no trigger');
assert(!shouldLoopByVideoTime(false, 10, 20, RATE_2997, outTime20 + 1), 'time: looping off past out: no trigger');

// Time-domain loop boundary check: valid range triggers at/past boundary time.
assert(shouldLoopByVideoTime(true, 10, 20, RATE_2997, outTime20), 'time: at boundary triggers');
assert(shouldLoopByVideoTime(true, 10, 20, RATE_2997, outTime20 + 0.001), 'time: 1ms past boundary triggers');
assert(shouldLoopByVideoTime(true, 10, 20, RATE_2997, outTime20 + 1), 'time: 1s past boundary triggers');

// Time-domain loop boundary check: before boundary does not trigger.
const inTime10 = frameToVideoTime(10, RATE_2997);
assert(!shouldLoopByVideoTime(true, 10, 20, RATE_2997, inTime10), 'time: at markIn: no trigger');
assert(!shouldLoopByVideoTime(true, 10, 20, RATE_2997, (inTime10 + outTime20) / 2), 'time: mid-range: no trigger');
assert(!shouldLoopByVideoTime(true, 10, 20, RATE_2997, outTime20 - 0.001), 'time: 1ms before boundary: no trigger');

// Time-domain loop boundary check: inverted/equal ranges never trigger.
assert(!shouldLoopByVideoTime(true, 20, 10, RATE_2997, 999), 'time: inverted range: no trigger');
assert(!shouldLoopByVideoTime(true, 10, 10, RATE_2997, 999), 'time: equal marks: no trigger');

// Time-domain loop boundary check: invalid video times never trigger.
assert(!shouldLoopByVideoTime(true, 10, 20, RATE_2997, Number.NaN), 'time: NaN: no trigger');
assert(!shouldLoopByVideoTime(true, 10, 20, RATE_2997, -1), 'time: negative: no trigger');
assert(!shouldLoopByVideoTime(true, 10, 20, RATE_2997, Number.NEGATIVE_INFINITY), 'time: -Infinity: no trigger');

// Time-domain loop boundary check: sub-frame accuracy (the key advantage over frame-based).
// At 29.97fps, frame 20 = 0.667333...s. A time of 0.6675s is past the boundary
// but rounds to frame 20 (same frame). Time-based check catches it; frame-based
// would need currentFrame >= 20 which is the same result here, but the time-based
// check is more precise for fractional boundaries.
assert(shouldLoopByVideoTime(true, 10, 20, RATE_2997, 0.6675), 'time: sub-frame past boundary triggers');

console.log('sourceMonitorPreview.test.ts: all checks passed');
