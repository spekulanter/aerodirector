// Self-asserting script, same convention as ./timelineGrid.test.ts.
// Run: node --experimental-strip-types src/studio/timelineZoomModel.test.ts
import {
  ZOOM_DEFAULT, ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, MIN_CLIP_PX,
  clampZoom, clampFitZoom, FIT_ZOOM_MIN, zoomIn, zoomOut, pixelsPerFlick, clipWidthPx, formatZoomPercent,
  zoomToFitDuration,
} from './timelineZoomModel.ts';
import { TRIM_HANDLE_PX, trimEdgeAtX } from './dragTrimModel.ts';
// @ts-expect-error — Node built-in; test runs under node --test, not tsc.
import { readFileSync } from 'node:fs';
// @ts-expect-error — Node built-in; test runs under node --test, not tsc.
import { resolve } from 'node:path';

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

// 1a. Fit may go below the manual minimum so a long programme fits on screen.
assert(FIT_ZOOM_MIN < ZOOM_MIN, 'fit minimum is below the manual minimum');
assert(clampFitZoom(0.05) === 0.05, 'fit zoom below manual min passes through');
assert(clampFitZoom(0.0001) === FIT_ZOOM_MIN, 'fit zoom clamps to its own min');
assert(clampFitZoom(10) === ZOOM_MAX, 'fit zoom clamps to max');
assert(clampFitZoom(NaN) === ZOOM_DEFAULT, 'fit zoom NaN falls back to default');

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

// 6a. Fit one selected clip to the viewport using flicks, not seconds.
assert(approx(zoomToFitDuration(oneSecFlicks * 10, 960) ?? 0, 896 / 705.6), '10s clip fits within padded viewport');
assert(zoomToFitDuration(0, 960) === null, 'zero-length clip cannot be fitted');
assert(zoomToFitDuration(oneSecFlicks, 48) === null, 'viewport without padding space cannot be fitted');
assert(zoomToFitDuration(oneSecFlicks / 10, 960) === ZOOM_MAX, 'short clip fit is clamped to max zoom');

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

console.log('timelineZoomModel.test.ts: sections 1-15 passed');

// 11. Cross-model invariant: MIN_CLIP_PX must leave a usable reorder zone
// between the two trim handles. trimEdgeAtX returns null in the middle
// (non-trim) zone; the reorder drag needs at least 8px there.
const MIN_REORDER_PX = 8;
assert(TRIM_HANDLE_PX === 8, 'trim handle is 8px (invariant basis)');
assert(MIN_CLIP_PX >= 2 * TRIM_HANDLE_PX + MIN_REORDER_PX,
  `MIN_CLIP_PX (${MIN_CLIP_PX}) >= 2*TRIM_HANDLE_PX + ${MIN_REORDER_PX} (${2 * TRIM_HANDLE_PX + MIN_REORDER_PX})`);

// 12. At MIN_CLIP_PX width, trimEdgeAtX returns null in the middle zone
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- clip field unused by trimEdgeAtX; only left/width matter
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

// 16. Regression: playhead marker pixel position changes when zoom changes.
// Timeline.tsx useLayoutEffect depends on zoom (added in PR #146) so the
// playhead markerLeft is recomputed after every zoom change. The pixel position
// is derived from ordered clip boxes via containerXForFlicks — when zoom
// changes, clip widths scale proportionally, so the same flicks value maps to
// a different pixel x. We inline the pure mapping here (the Timeline.tsx
// function is not importable without React) and assert the invariant.
function playheadPixelX(
  ordered: { seqStart: number; duration: number; boxLeft: number; boxWidth: number }[],
  flicks: number,
): number | null {
  if (ordered.length === 0) return null;
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const clipEnd = (c: { seqStart: number; duration: number }) => c.seqStart + c.duration;
  if (flicks <= first.seqStart) return first.boxLeft;
  if (flicks >= clipEnd(last)) return last.boxLeft + last.boxWidth;
  for (const { seqStart, duration, boxLeft, boxWidth } of ordered) {
    if (flicks < seqStart) return boxLeft;
    if (flicks <= seqStart + duration) {
      return boxLeft + ((flicks - seqStart) / Math.max(1, duration)) * boxWidth;
    }
  }
  return null;
}

// Build ordered boxes at two zoom levels: same clips, same flicks, different widths.
const REGRESSION_CLIP_DURATION = 500_000_000; // ~0.5s
const REGRESSION_PLAYHEAD = 250_000_000; // mid-clip
const boxesAtZoom = (zoom: number) => [{
  seqStart: 0,
  duration: REGRESSION_CLIP_DURATION,
  boxLeft: 0,
  boxWidth: clipWidthPx(REGRESSION_CLIP_DURATION, zoom),
}];
const px1 = playheadPixelX(boxesAtZoom(ZOOM_DEFAULT), REGRESSION_PLAYHEAD);
const px2 = playheadPixelX(boxesAtZoom(2.0), REGRESSION_PLAYHEAD);
const px4 = playheadPixelX(boxesAtZoom(ZOOM_MAX), REGRESSION_PLAYHEAD);
const pxMin = playheadPixelX(boxesAtZoom(ZOOM_MIN), REGRESSION_PLAYHEAD);
assert(px1 !== null && px2 !== null && px4 !== null && pxMin !== null, 'playhead pixel computed at all zoom levels');
assert(px2! > px1!, `zoom 2.0 playhead px (${px2}) > zoom 1.0 (${px1}) — marker moves on zoom change`);
assert(px4! > px2!, `zoom 4.0 playhead px (${px4}) > zoom 2.0 (${px2}) — marker moves on zoom change`);
assert(px1! > pxMin!, `zoom 1.0 playhead px (${px1}) > zoom 0.25 (${pxMin}) — marker moves on zoom change`);
// Proportional: doubling zoom doubles the pixel position (same fraction of doubled width).
assert(approx(px2!, px1! * 2, 0.01), `playhead px scales proportionally with zoom (2x = 2× px)`);
assert(approx(px4!, px1! * 4, 0.01), `playhead px scales proportionally with zoom (4x = 4× px)`);
// Multi-clip: playhead in a gap between clips also shifts with zoom.
const gapBoxes = (zoom: number) => [
  { seqStart: 0, duration: 200_000_000, boxLeft: 0, boxWidth: clipWidthPx(200_000_000, zoom) },
  { seqStart: 400_000_000, duration: 200_000_000, boxLeft: clipWidthPx(200_000_000, zoom) + 2, boxWidth: clipWidthPx(200_000_000, zoom) },
];
const gapPx1 = playheadPixelX(gapBoxes(ZOOM_DEFAULT), 300_000_000); // in the gap
const gapPx2 = playheadPixelX(gapBoxes(2.0), 300_000_000);
assert(gapPx1 !== null && gapPx2 !== null, 'playhead in gap computes at both zooms');
assert(gapPx2! > gapPx1!, `gap playhead px shifts with zoom (${gapPx2} > ${gapPx1})`);
console.log('timelineZoomModel.test.ts: section 16 (playhead zoom regression) passed');

// 17. Regression: help text points to toolbar buttons, does not advertise
// unsupported keyboard shortcuts for zoom. PR #146 separated the zoom help
// into its own line referencing the +/−/↺ buttons; the keyboard help line
// must not mention zoom shortcuts that don't exist.
// @ts-expect-error — import.meta.dirname is Node 21+; test runs under node --test, not tsc.
const timelineSrc = readFileSync(resolve(import.meta.dirname, 'Timeline.tsx'), 'utf-8');
// Zoom help must reference the toolbar buttons
const zoomHelpMatch = timelineSrc.match(/zoom:\s*use the \+\/−\/↺ buttons in the toolbar above/);
assert(zoomHelpMatch !== null, 'zoom help text references toolbar buttons (+/−/↺)');
// Extract the keyboard help div content — may contain JSX {expressions} with braces
const keysHelpMatch = timelineSrc.match(/keys:\s*[\s\S]*?<\/div>/);
assert(keysHelpMatch !== null, 'keyboard help div exists');
const keysHelpText = keysHelpMatch![0];
assert(!/zoom/.test(keysHelpText), 'keyboard help does not mention zoom (zoom is button-only)');
assert(!/\+\/−\/↺/.test(keysHelpText), 'keyboard help does not reference zoom button symbols');
// The zoom help div must not advertise any keyboard modifier shortcuts
const zoomHelpDiv = timelineSrc.match(/zoom:\s*use the[^<]+/);
assert(zoomHelpDiv !== null, 'zoom help div found');
const zoomHelpText = zoomHelpDiv![0];
assert(!/Ctrl/i.test(zoomHelpText), 'zoom help does not mention Ctrl shortcut');
assert(!/Alt/i.test(zoomHelpText), 'zoom help does not mention Alt shortcut');
assert(!/Meta/i.test(zoomHelpText), 'zoom help does not mention Meta shortcut');
assert(!/shortcut/i.test(zoomHelpText), 'zoom help does not mention "shortcut"');
console.log('timelineZoomModel.test.ts: section 17 (help text regression) passed');

console.log('timelineZoomModel.test.ts: all checks passed (sections 1-17)');
