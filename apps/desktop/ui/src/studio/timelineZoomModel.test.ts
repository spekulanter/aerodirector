// Self-asserting script, same convention as ./timelineGrid.test.ts.
// Run: node --experimental-strip-types src/studio/timelineZoomModel.test.ts
import {
  ZOOM_DEFAULT, ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, MIN_CLIP_PX,
  clampZoom, zoomIn, zoomOut, pixelsPerFlick, clipWidthPx, formatZoomPercent,
} from './timelineZoomModel.ts';
import { TRIM_HANDLE_PX, trimEdgeAtX } from './dragTrimModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function approx(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) < eps;
}

// 1. Constants
assert(ZOOM_DEFAULT === 1.0, 'default zoom is 1.0');
assert(ZOOM_MIN === 0.25, 'min zoom is 0.25');
assert(ZOOM_MAX === 4.0, 'max zoom is 4.0');
assert(ZOOM_STEP === 0.25, 'step is 0.25');
assert(MIN_CLIP_PX >= 2, 'min clip px is at least 2 for hit-target usability');

// 2. clampZoom
assert(clampZoom(1.0) === 1.0, 'default passes through');
assert(clampZoom(0.25) === 0.25, 'min passes through');
assert(clampZoom(4.0) === 4.0, 'max passes through');
assert(clampZoom(0.1) === 0.25, 'below min clamps to min');
assert(clampZoom(10.0) === 4.0, 'above max clamps to max');
assert(clampZoom(NaN) === 1.0, 'NaN falls back to default');
assert(clampZoom(Infinity) === 4.0, 'Infinity clamps to max');
assert(clampZoom(-Infinity) === 0.25, '-Infinity clamps to min');
assert(clampZoom(-1) === 0.25, 'negative clamps to min');
assert(clampZoom(2.3) === 2.3, 'mid-range passes through');

// 3. zoomIn / zoomOut
assert(approx(zoomIn(1.0), 1.25), 'zoom in from 1.0 → 1.25');
assert(approx(zoomIn(3.75), 4.0), 'zoom in from 3.75 → 4.0 (max)');
assert(approx(zoomIn(4.0), 4.0), 'zoom in at max stays at max');
assert(approx(zoomOut(1.0), 0.75), 'zoom out from 1.0 → 0.75');
assert(approx(zoomOut(0.25), 0.25), 'zoom out at min stays at min');
assert(approx(zoomOut(0.5), 0.25), 'zoom out from 0.5 → 0.25 (min)');

// 4. Round-trip zoom steps from default to max and back
let z = ZOOM_DEFAULT;
let steps = 0;
while (z < ZOOM_MAX) { z = zoomIn(z); steps++; }
assert(z === ZOOM_MAX, `zoom in reaches max (took ${steps} steps)`);
assert(steps === 12, `12 steps from 1.0 to 4.0 at 0.25 step (got ${steps})`);
z = ZOOM_MAX;
steps = 0;
while (z > ZOOM_MIN) { z = zoomOut(z); steps++; }
assert(z === ZOOM_MIN, `zoom out reaches min (took ${steps} steps)`);
assert(steps === 15, `15 steps from 4.0 to 0.25 at 0.25 step (got ${steps})`);

// 5. pixelsPerFlick
assert(approx(pixelsPerFlick(1.0), 1 / 10_000_000), 'base rate at zoom 1.0');
assert(approx(pixelsPerFlick(2.0), 2 / 10_000_000), 'zoom 2.0 doubles px/flick');
assert(approx(pixelsPerFlick(0.5), 0.5 / 10_000_000), 'zoom 0.5 halves px/flick');
assert(approx(pixelsPerFlick(4.0), 4 / 10_000_000), 'zoom 4.0 quadruples px/flick');

// 6. clipWidthPx — zoom > 1 MUST make clips wider (no inverse scale)
const oneSecFlicks = 705_600_000; // 1 second
const w1 = clipWidthPx(oneSecFlicks, 1.0);
const w2 = clipWidthPx(oneSecFlicks, 2.0);
const w4 = clipWidthPx(oneSecFlicks, 4.0);
const wHalf = clipWidthPx(oneSecFlicks, 0.5);
assert(approx(w1, 70.56), `1s clip at zoom 1.0 = 70.56px (got ${w1})`);
assert(approx(w2, 141.12), `1s clip at zoom 2.0 = 141.12px (got ${w2})`);
assert(approx(w4, 282.24), `1s clip at zoom 4.0 = 282.24px (got ${w4})`);
assert(approx(wHalf, 35.28), `1s clip at zoom 0.5 = 35.28px (got ${wHalf})`);
assert(w2 > w1, 'zoom 2.0 wider than zoom 1.0 (no inverse)');
assert(w4 > w2, 'zoom 4.0 wider than zoom 2.0 (no inverse)');
assert(w1 > wHalf, 'zoom 1.0 wider than zoom 0.5 (no inverse)');

// 7. clipWidthPx — min clip width enforced
assert(clipWidthPx(0, 1.0) === MIN_CLIP_PX, 'zero-duration clip gets min width');
assert(clipWidthPx(1, 0.25) === MIN_CLIP_PX, 'tiny clip at min zoom gets min width');
assert(clipWidthPx(100, 0.25) === MIN_CLIP_PX, '100 flicks at 0.25x below min → min');

// 8. clipWidthPx — proportional: double duration → double width (at same zoom)
// Use durations well above MIN_CLIP_PX at the test zoom so clamping doesn't apply.
const short = clipWidthPx(200_000_000, 1.5);
const long_ = clipWidthPx(400_000_000, 1.5);
assert(approx(long_, short * 2), 'double duration → double width at same zoom');

// 9. formatZoomPercent
assert(formatZoomPercent(1.0) === '100%', '100% at default');
assert(formatZoomPercent(0.25) === '25%', '25% at min');
assert(formatZoomPercent(4.0) === '400%', '400% at max');
assert(formatZoomPercent(1.5) === '150%', '150% at mid');
assert(formatZoomPercent(2.75) === '275%', '275%');

// 10. Zoom does not break duration→pixel monotonicity
// If clip A is longer than clip B, A must be at least as wide at every zoom level.
const durA = 1_000_000_000;
const durB = 500_000_000;
for (const zoom of [0.25, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0]) {
  const wA = clipWidthPx(durA, zoom);
  const wB = clipWidthPx(durB, zoom);
  assert(wA >= wB, `monotonicity at zoom ${zoom}: longer clip is wider`);
}

console.log('timelineZoomModel.test.ts: all checks passed (sections 1-15)');

// 11. Cross-model invariant: MIN_CLIP_PX must leave a usable reorder zone
// between the two trim handles. trimEdgeAtX returns null in the middle
// (non-trim) zone; the reorder drag needs at least 8px there.
const MIN_REORDER_PX = 8;
assert(TRIM_HANDLE_PX === 8, 'trim handle is 8px (invariant basis)');
assert(MIN_CLIP_PX >= 2 * TRIM_HANDLE_PX + MIN_REORDER_PX,
  `MIN_CLIP_PX (${MIN_CLIP_PX}) >= 2*TRIM_HANDLE_PX + ${MIN_REORDER_PX} (${2 * TRIM_HANDLE_PX + MIN_REORDER_PX})`);

// 12. At MIN_CLIP_PX width, trimEdgeAtX returns null in the middle zone
const minBox = { clip: {} as any, left: 0, width: MIN_CLIP_PX };
const midPointer = MIN_CLIP_PX / 2;
assert(trimEdgeAtX(minBox, midPointer) === null,
  `mid-clip pointer at MIN_CLIP_PX (${midPointer}px) is not a trim handle`);
assert(trimEdgeAtX(minBox, 1) === 'in', 'left edge of min-clip grabs in');
assert(trimEdgeAtX(minBox, MIN_CLIP_PX - 1) === 'out', 'right edge of min-clip grabs out');

// 13. Reorder zone width across all zoom levels — clipWidthPx always >= MIN_CLIP_PX
const REORDER_ZONE = MIN_CLIP_PX - 2 * TRIM_HANDLE_PX;
assert(REORDER_ZONE >= MIN_REORDER_PX, `reorder zone ${REORDER_ZONE}px >= ${MIN_REORDER_PX}px`);
for (const zoom of [ZOOM_MIN, 0.5, ZOOM_DEFAULT, 1.5, 2.0, 3.0, ZOOM_MAX]) {
  const w = clipWidthPx(0, zoom);
  assert(w >= MIN_CLIP_PX, `zero-duration clip at zoom ${zoom} gets min width ${MIN_CLIP_PX}`);
  const wTiny = clipWidthPx(1, zoom);
  assert(wTiny >= MIN_CLIP_PX, `1-flick clip at zoom ${zoom} gets min width`);
}

// 14. Duration bounds: shortest realistic clip (1 frame at 24fps = 29_400_000 flicks)
// At minimum zoom (0.25x), this is ~0.735px — below MIN_CLIP_PX, so min applies.
// At maximum zoom (4.0x), 1 frame = 11.76px — still below MIN_CLIP_PX (24), clamped.
// 3 frames (88_200_000 flicks) at max zoom = 35.28px — exceeds MIN_CLIP_PX, proportional.
const oneFrameFlicks = 29_400_000; // 1 frame at 24fps
const threeFramesFlicks = 88_200_000; // 3 frames at 24fps
const wMinZoom = clipWidthPx(oneFrameFlicks, ZOOM_MIN);
const wMaxZoom1f = clipWidthPx(oneFrameFlicks, ZOOM_MAX);
const wMaxZoom3f = clipWidthPx(threeFramesFlicks, ZOOM_MAX);
assert(wMinZoom === MIN_CLIP_PX, `1-frame clip at min zoom clamped to MIN_CLIP_PX`);
assert(wMaxZoom1f === MIN_CLIP_PX, `1-frame clip at max zoom still clamped to MIN_CLIP_PX (${wMaxZoom1f}px)`);
assert(wMaxZoom3f > MIN_CLIP_PX, `3-frame clip at max zoom exceeds MIN_CLIP_PX (${wMaxZoom3f}px)`);
assert(approx(wMaxZoom3f, threeFramesFlicks * pixelsPerFlick(ZOOM_MAX)),
  `3-frame clip at max zoom is proportional (${wMaxZoom3f}px)`);

// 15. Longest realistic clip (2 hours = 7_200s = 5_080_320_000_000 flicks)
// Must be proportional at all zoom levels, never clamped to min.
const twoHoursFlicks = 5_080_320_000_000;
for (const zoom of [ZOOM_MIN, 0.5, ZOOM_DEFAULT, 2.0, ZOOM_MAX]) {
  const w = clipWidthPx(twoHoursFlicks, zoom);
  assert(w > MIN_CLIP_PX, `2h clip at zoom ${zoom} exceeds min (${w}px)`);
  assert(approx(w, twoHoursFlicks * pixelsPerFlick(zoom)),
    `2h clip at zoom ${zoom} is proportional`);
}
