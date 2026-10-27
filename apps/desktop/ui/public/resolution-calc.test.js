// Resolution Calculator — self-asserting tests for pure functions
// Run with: node --experimental-strip-types resolution-calc.test.js

import {
  gcd,
  reduceRatio,
  parseResolution,
  formatResolution,
  parseAspectRatio,
  formatAspectRatio,
  scaleByWidth,
  scaleByHeight,
  scaleByPercent,
  pixelCount,
  formatPixelCount,
  megapixels,
  formatMegapixels,
  classifyResolution,
  validateResolutionInput,
  validateAspectRatioInput,
  validatePositiveInt,
  validatePositiveNumber,
  COMMON_RESOLUTIONS,
  MAX_SAFE_DIGITS,
} from "./resolution-calc.js";

var passed = 0;
var failed = 0;

function assert(condition, message) {
  if (condition) {
    passed++;
  } else {
    failed++;
    console.error("FAIL: " + message);
  }
}

function assertEq(actual, expected, message) {
  var actualStr = JSON.stringify(actual);
  var expectedStr = JSON.stringify(expected);
  if (actualStr === expectedStr) {
    passed++;
  } else {
    failed++;
    console.error("FAIL: " + message + " — expected " + expectedStr + ", got " + actualStr);
  }
}

// gcd tests
assertEq(gcd(16, 9), 1, "gcd(16, 9) = 1");
assertEq(gcd(1920, 1080), 120, "gcd(1920, 1080) = 120");
assertEq(gcd(100, 75), 25, "gcd(100, 75) = 25");
assertEq(gcd(0, 5), 5, "gcd(0, 5) = 5");
assertEq(gcd(7, 0), 7, "gcd(7, 0) = 7");

// reduceRatio tests
assertEq(reduceRatio(1920, 1080), { w: 16, h: 9 }, "reduceRatio(1920, 1080) = 16:9");
assertEq(reduceRatio(1280, 720), { w: 16, h: 9 }, "reduceRatio(1280, 720) = 16:9");
assertEq(reduceRatio(640, 480), { w: 4, h: 3 }, "reduceRatio(640, 480) = 4:3");
assertEq(reduceRatio(0, 100), null, "reduceRatio(0, 100) = null");
assertEq(reduceRatio(100, 0), null, "reduceRatio(100, 0) = null");
assertEq(reduceRatio(-10, 20), null, "reduceRatio(-10, 20) = null");

// parseResolution tests
assertEq(parseResolution("1920x1080"), { w: 1920, h: 1080 }, "parseResolution('1920x1080')");
assertEq(parseResolution("3840×2160"), { w: 3840, h: 2160 }, "parseResolution('3840×2160') with unicode ×");
assertEq(parseResolution("1280 X 720"), { w: 1280, h: 720 }, "parseResolution('1280 X 720') case-insensitive");
assertEq(parseResolution("  720x480  "), { w: 720, h: 480 }, "parseResolution with whitespace");
assertEq(parseResolution("0x1080"), null, "parseResolution('0x1080') = null");
assertEq(parseResolution("1920x0"), null, "parseResolution('1920x0') = null");
assertEq(parseResolution("invalid"), null, "parseResolution('invalid') = null");
assertEq(parseResolution(""), null, "parseResolution('') = null");
assertEq(parseResolution(null), null, "parseResolution(null) = null");

// parseResolution safe-integer rejection tests
assertEq(parseResolution("9999999999999999x1080"), null, "parseResolution rejects 16-digit width (> MAX_SAFE_INTEGER)");
assertEq(parseResolution("1920x9999999999999999"), null, "parseResolution rejects 16-digit height");
assertEq(parseResolution("99999999999999999x1080"), null, "parseResolution rejects 17-digit width");
assertEq(parseResolution("1920x99999999999999999999999"), null, "parseResolution rejects huge height string");
assertEq(parseResolution("999999999999999999999999999x1"), null, "parseResolution rejects 27-digit width");
assert(MAX_SAFE_DIGITS === 16, "MAX_SAFE_DIGITS is 16");
assertEq(parseResolution("999999999999999x1080"), { w: 999999999999999, h: 1080 }, "parseResolution accepts 15-digit width (safe)");

// formatResolution tests
assertEq(formatResolution(1920, 1080), "1920 \u00d7 1080", "formatResolution(1920, 1080)");
assertEq(formatResolution(3840, 2160), "3840 \u00d7 2160", "formatResolution(3840, 2160)");
assertEq(formatResolution(1280.7, 720.3), "1281 \u00d7 720", "formatResolution rounds fractional");

// parseAspectRatio tests
assertEq(parseAspectRatio("16:9"), { w: 16, h: 9 }, "parseAspectRatio('16:9')");
assertEq(parseAspectRatio("4:3"), { w: 4, h: 3 }, "parseAspectRatio('4:3')");
assertEq(parseAspectRatio("16/9"), { w: 16, h: 9 }, "parseAspectRatio('16/9') with slash");
assertEq(parseAspectRatio("1.78"), { w: 89, h: 50 }, "parseAspectRatio('1.78') decimal");
assertEq(parseAspectRatio("  2.35  "), { w: 47, h: 20 }, "parseAspectRatio('2.35') with whitespace");
assertEq(parseAspectRatio("0:0"), null, "parseAspectRatio('0:0') = null");
assertEq(parseAspectRatio("-16:9"), null, "parseAspectRatio('-16:9') = null");
assertEq(parseAspectRatio("invalid"), null, "parseAspectRatio('invalid') = null");

// formatAspectRatio tests
assertEq(formatAspectRatio(16, 9), "16:9", "formatAspectRatio(16, 9)");
assertEq(formatAspectRatio(4, 3), "4:3", "formatAspectRatio(4, 3)");

// scaleByWidth tests
assertEq(scaleByWidth(1920, 1080, 1280), 720, "scaleByWidth(1920, 1080, 1280) = 720");
assertEq(scaleByWidth(3840, 2160, 1920), 1080, "scaleByWidth(3840, 2160, 1920) = 1080");
assertEq(scaleByWidth(1920, 1080, 0), null, "scaleByWidth with zero target = null");
assertEq(scaleByWidth(0, 1080, 1280), null, "scaleByWidth with zero source = null");

// scaleByHeight tests
assertEq(scaleByHeight(1920, 1080, 720), 1280, "scaleByHeight(1920, 1080, 720) = 1280");
assertEq(scaleByHeight(3840, 2160, 1080), 1920, "scaleByHeight(3840, 2160, 1080) = 1920");

// scaleByPercent tests
assertEq(scaleByPercent(1920, 1080, 50), { w: 960, h: 540 }, "scaleByPercent 50%");
assertEq(scaleByPercent(1920, 1080, 200), { w: 3840, h: 2160 }, "scaleByPercent 200%");
assertEq(scaleByPercent(1920, 1080, 0), null, "scaleByPercent 0% = null");

// pixelCount tests
assertEq(pixelCount(1920, 1080), 2073600, "pixelCount(1920, 1080) = 2073600");
assertEq(pixelCount(3840, 2160), 8294400, "pixelCount(3840, 2160) = 8294400");
assertEq(pixelCount(0, 1080), null, "pixelCount with zero = null");

// formatPixelCount tests
assertEq(formatPixelCount(2073600), "2,073,600", "formatPixelCount with thousands separator");
assertEq(formatPixelCount(1000), "1,000", "formatPixelCount(1000)");
assertEq(formatPixelCount(500), "500", "formatPixelCount(500) no separator");

// megapixels tests
assertEq(megapixels(1920, 1080), 2.0736, "megapixels(1920, 1080) ≈ 2.1");
assertEq(megapixels(3840, 2160), 8.2944, "megapixels(3840, 2160) ≈ 8.3");

// formatMegapixels tests
assertEq(formatMegapixels(2.0736), "2.1 MP", "formatMegapixels(2.0736)");
assertEq(formatMegapixels(8.2944), "8.3 MP", "formatMegapixels(8.2944)");

// classifyResolution tests
assertEq(classifyResolution(3840, 2160), "4K UHD", "classifyResolution 4K UHD");
assertEq(classifyResolution(1920, 1080), "1080p FHD", "classifyResolution 1080p FHD");
assertEq(classifyResolution(1280, 720), "720p HD", "classifyResolution 720p HD");
assertEq(classifyResolution(2560, 1440), "QHD", "classifyResolution QHD");
assertEq(classifyResolution(2000, 1100), "1080p-class", "classifyResolution near-1080p");
assertEq(classifyResolution(500, 300), null, "classifyResolution small = null");

// validateResolutionInput tests
assertEq(validateResolutionInput("1920x1080"), { value: { w: 1920, h: 1080 }, error: null }, "validateResolutionInput valid");
assert(validateResolutionInput("invalid").error !== null, "validateResolutionInput invalid has error");
assert(validateResolutionInput("").error !== null, "validateResolutionInput empty has error");

// validateAspectRatioInput tests
assertEq(validateAspectRatioInput("16:9"), { value: { w: 16, h: 9 }, error: null }, "validateAspectRatioInput valid");
assert(validateAspectRatioInput("invalid").error !== null, "validateAspectRatioInput invalid has error");

// validatePositiveInt tests
assertEq(validatePositiveInt("100"), { value: 100, error: null }, "validatePositiveInt valid");
assert(validatePositiveInt("0").error !== null, "validatePositiveInt zero has error");
assert(validatePositiveInt("-5").error !== null, "validatePositiveInt negative has error");
assert(validatePositiveInt("abc").error !== null, "validatePositiveInt non-numeric has error");

// validatePositiveInt safe-integer rejection tests
assert(validatePositiveInt("9999999999999999").error !== null, "validatePositiveInt rejects 16-digit value (> MAX_SAFE_INTEGER)");
assert(validatePositiveInt("99999999999999999").error !== null, "validatePositiveInt rejects 17-digit value");
assert(validatePositiveInt("99999999999999999999999").error !== null, "validatePositiveInt rejects 23-digit value");
assert(validatePositiveInt("999999999999999999999999999999").error !== null, "validatePositiveInt rejects 30-digit value");
assertEq(validatePositiveInt("999999999999999"), { value: 999999999999999, error: null }, "validatePositiveInt accepts 15-digit value (safe)");

// validatePositiveNumber tests
assertEq(validatePositiveNumber("50.5"), { value: 50.5, error: null }, "validatePositiveNumber valid decimal");
assert(validatePositiveNumber("0").error !== null, "validatePositiveNumber zero has error");

// COMMON_RESOLUTIONS tests
assert(COMMON_RESOLUTIONS.length > 0, "COMMON_RESOLUTIONS is not empty");
assertEq(COMMON_RESOLUTIONS[0], { label: "4K UHD", w: 3840, h: 2160 }, "COMMON_RESOLUTIONS[0] is 4K UHD");

// Summary
console.log("\n=== Resolution Calculator Tests ===");
console.log("Passed: " + passed);
console.log("Failed: " + failed);
console.log("Total: " + (passed + failed));

if (failed > 0) {
  process.exit(1);
} else {
  console.log("\nAll tests passed!");
}
