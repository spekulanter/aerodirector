// Self-asserting tests for resolution classification and labeling helpers.
// Run: node --experimental-strip-types src/studio/resolutionInfo.test.ts
import {
  classifyResolution,
  formatResolutionLabel,
  resolutionMegapixels,
  aspectRatio,
} from './resolutionInfo.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- classifyResolution ---

assert(classifyResolution(4320) === 'uhd_8k', '4320 → 8K UHD');
assert(classifyResolution(8640) === 'uhd_8k', '8640 (true 8K) → 8K UHD');
assert(classifyResolution(2160) === 'uhd_4k', '2160 → 4K UHD');
assert(classifyResolution(3840) === 'uhd_4k', '3840 (4K width used as height) → 4K UHD');
assert(classifyResolution(1440) === 'qhd', '1440 → QHD');
assert(classifyResolution(1080) === 'fhd', '1080 → Full HD');
assert(classifyResolution(720) === 'hd', '720 → HD');
assert(classifyResolution(576) === 'sd', '576 (PAL) → SD');
assert(classifyResolution(480) === 'sd', '480 (NTSC) → SD');
assert(classifyResolution(240) === 'sd', '240 → SD');
assert(classifyResolution(0) === 'unknown', '0 → unknown');
assert(classifyResolution(-100) === 'unknown', 'negative → unknown');
assert(classifyResolution(Infinity) === 'unknown', 'Infinity → unknown');
assert(classifyResolution(NaN) === 'unknown', 'NaN → unknown');

// Non-standard heights bucket to closest lower tier.
assert(classifyResolution(1000) === 'hd', '1000 (between HD and FHD) → HD');
assert(classifyResolution(900) === 'hd', '900 → HD');
assert(classifyResolution(1200) === 'fhd', '1200 (between HD and FHD) → FHD');
assert(classifyResolution(1600) === 'qhd', '1600 (between FHD and QHD) → QHD');
assert(classifyResolution(3000) === 'uhd_4k', '3000 (between QHD and 4K) → 4K UHD');

// --- resolutionMegapixels ---

assert(resolutionMegapixels(3840, 2160) === 8.3, '4K → 8.3 MP');
assert(resolutionMegapixels(1920, 1080) === 2.1, '1080p → 2.1 MP');
assert(resolutionMegapixels(1280, 720) === 0.9, '720p → 0.9 MP');
assert(resolutionMegapixels(640, 480) === 0.3, 'VGA → 0.3 MP');
assert(resolutionMegapixels(0, 1080) === 0, 'zero width → 0');
assert(resolutionMegapixels(1920, 0) === 0, 'zero height → 0');
assert(resolutionMegapixels(-1, 1080) === 0, 'negative width → 0');

// --- aspectRatio ---

assert(aspectRatio(1920, 1080) === '16:9', '1920×1080 → 16:9');
assert(aspectRatio(3840, 2160) === '16:9', '3840×2160 → 16:9');
assert(aspectRatio(1280, 960) === '4:3', '1280×960 → 4:3');
assert(aspectRatio(640, 480) === '4:3', '640×480 → 4:3');
assert(aspectRatio(2560, 1080) === '64:27', '2560×1080 ultrawide → 64:27');
assert(aspectRatio(100, 100) === '1:1', 'square → 1:1');
assert(aspectRatio(0, 1080) === null, 'zero width → null');
assert(aspectRatio(1920, 0) === null, 'zero height → null');
assert(aspectRatio(-1, 1080) === null, 'negative → null');
assert(aspectRatio(NaN, 1080) === null, 'NaN → null');

// --- formatResolutionLabel ---

assert(formatResolutionLabel(3840, 2160) === '3840\u00D72160 (4K UHD)', '4K label');
assert(formatResolutionLabel(1920, 1080) === '1920\u00D71080 (Full HD)', '1080p label');
assert(formatResolutionLabel(1280, 720) === '1280\u00D7720 (HD)', '720p label');
assert(formatResolutionLabel(640, 480) === '640\u00D7480 (SD)', 'SD label');
assert(formatResolutionLabel(7680, 4320) === '7680\u00D74320 (8K UHD)', '8K label');

// Non-standard resolution gets closest lower classification.
assert(formatResolutionLabel(1024, 576) === '1024\u00D7576 (SD)', 'non-standard 576 → SD');
assert(formatResolutionLabel(960, 540) === '960\u00D7540 (SD)', 'non-standard 540 → SD');

// Invalid dimensions.
assert(formatResolutionLabel(0, 0) === 'Unknown resolution', '0×0 → Unknown');
assert(formatResolutionLabel(-1, 1080) === 'Unknown resolution', 'negative → Unknown');
assert(formatResolutionLabel(NaN, 1080) === 'Unknown resolution', 'NaN → Unknown');

// With megapixels.
const withMP = formatResolutionLabel(3840, 2160, { includeMegapixels: true });
assert(withMP === '3840\u00D72160 (4K UHD) \u00B7 8.3 MP', `4K with MP: got "${withMP}"`);

// With aspect ratio.
const withAR = formatResolutionLabel(1920, 1080, { includeAspectRatio: true });
assert(withAR === '1920\u00D71080 (Full HD) \u00B7 16:9', `1080p with AR: got "${withAR}"`);

// With both.
const withBoth = formatResolutionLabel(3840, 2160, { includeMegapixels: true, includeAspectRatio: true });
assert(withBoth === '3840\u00D72160 (4K UHD) \u00B7 8.3 MP \u00B7 16:9', `4K with both: got "${withBoth}"`);

// Invalid with options still returns Unknown.
assert(formatResolutionLabel(0, 0, { includeMegapixels: true }) === 'Unknown resolution', 'invalid with options → Unknown');

// Fractional dimensions are truncated (1079 < 1080 → HD, not Full HD).
assert(formatResolutionLabel(1920.7, 1079.3) === '1920\u00D71079 (HD)', 'fractional dims truncated');

// --- Edge cases (Codex review fixes) ---

// Megapixel overflow guard: very large finite dims whose product overflows to Infinity.
assert(resolutionMegapixels(1e200, 1e200) === 0, '1e200² overflows → 0');
assert(resolutionMegapixels(1e300, 1e300) === 0, '1e300² overflows → 0');
assert(resolutionMegapixels(2, Number.MAX_VALUE) === 0, '2 × MAX_VALUE overflows → 0');
// Sanity: large but non-overflowing product still works.
assert(resolutionMegapixels(1e150, 1) > 0, '1e150 × 1 does not overflow → positive');

// Aspect ratio safe-integer guard: truncated dims beyond MAX_SAFE_INTEGER → null.
assert(aspectRatio(Number.MAX_SAFE_INTEGER + 2, 1080) === null, 'beyond safe integer → null');
assert(aspectRatio(1920, Number.MAX_SAFE_INTEGER + 2) === null, 'height beyond safe integer → null');
// Fractional inputs are truncated to integers before GCD.
assert(aspectRatio(1920.9, 1079.1) === '1920:1079', 'fractional truncated to integers');

// classifyResolution contract: every positive finite height gets a tier (never 'unknown').
assert(classifyResolution(1) === 'sd', 'height 1 → SD (threshold floor)');
assert(classifyResolution(719) === 'sd', 'height 719 → SD (just below HD)');
assert(classifyResolution(720) === 'hd', 'height 720 → HD (exact threshold)');
assert(classifyResolution(1e10) === 'uhd_8k', 'huge height → 8K UHD (above 4320)');

// Fractional values that truncate to zero must not produce invalid labels.
assert(formatResolutionLabel(0.5, 1080) === 'Unknown resolution', '0.5×1080 truncates to 0×1080 → Unknown');
assert(formatResolutionLabel(0.5, 0.5) === 'Unknown resolution', '0.5×0.5 truncates to 0×0 → Unknown');
assert(formatResolutionLabel(0.9, 0.9) === 'Unknown resolution', '0.9×0.9 truncates to 0×0 → Unknown');
assert(formatResolutionLabel(1, 0.5) === 'Unknown resolution', '1×0.5 truncates to 1×0 → Unknown');
// Sanity: fractional values that truncate to ≥1 still work.
assert(formatResolutionLabel(1.5, 1.5) === '1\u00D71 (SD)', '1.5×1.5 truncates to 1×1 → SD');

console.log('resolutionInfo.test.ts passed (54/54)');
