// Tests for Depth of Field calculator pure functions
// Run: node --experimental-strip-types dof-calc.test.js

import {
  sensorDiagonal,
  circleOfConfusion,
  hyperfocalDistance,
  depthOfField,
  formatDistance,
  formatCoC,
  parsePositiveNumber,
  SENSOR_PRESETS,
} from "./dof-calc.js";

var passed = 0;
var failed = 0;

function assert(label, actual, expected, tolerance) {
  if (expected === Infinity) {
    if (actual === Infinity) { passed++; return; }
    failed++;
    console.error("FAIL: " + label + " — expected Infinity, got " + actual);
    return;
  }
  if (isNaN(expected)) {
    if (isNaN(actual)) { passed++; return; }
    failed++;
    console.error("FAIL: " + label + " — expected NaN, got " + actual);
    return;
  }
  var tol = tolerance || 0.001;
  if (Math.abs(actual - expected) < tol) {
    passed++;
  } else {
    failed++;
    console.error("FAIL: " + label + " — expected " + expected + ", got " + actual);
  }
}

// --- sensorDiagonal ---
assert("sensorDiagonal 36x24 (full frame)", sensorDiagonal(36, 24), 43.267, 0.001);
assert("sensorDiagonal 23.5x15.6 (APS-C)", sensorDiagonal(23.5, 15.6), 28.207, 0.001);
assert("sensorDiagonal 17.3x13 (MFT)", sensorDiagonal(17.3, 13), 21.640, 0.001);
assert("sensorDiagonal rejects zero", sensorDiagonal(0, 24), NaN);
assert("sensorDiagonal rejects negative", sensorDiagonal(-36, 24), NaN);
assert("sensorDiagonal rejects NaN", sensorDiagonal(NaN, 24), NaN);

// --- circleOfConfusion ---
assert("CoC full-frame 1500 lines", circleOfConfusion(43.267, 1500), 0.02884, 0.0001);
assert("CoC MFT 1500 lines", circleOfConfusion(21.626, 1500), 0.01442, 0.0001);
assert("CoC rejects zero diagonal", circleOfConfusion(0, 1500), NaN);
assert("CoC rejects zero resolution", circleOfConfusion(43, 0), NaN);

// --- hyperfocalDistance ---
// Verify H = f²/(N×c) + f relationship directly
var h1 = hyperfocalDistance(50, 8, 0.029);
assert("hyperfocal 50mm f/8 CoC=0.029", h1, (50*50)/(8*0.029) + 50, 0.01);
var h2 = hyperfocalDistance(24, 11, 0.029);
assert("hyperfocal 24mm f/11 CoC=0.029", h2, (24*24)/(11*0.029) + 24, 0.01);
// Verify computed CoC from full-frame sensor produces a reasonable hyperfocal
var cocFF = sensorDiagonal(36, 24) / 1500;
var h3 = hyperfocalDistance(50, 8, cocFF);
assert("hyperfocal 50mm f/8 full-frame CoC > 10000", h3 > 10000, true);
assert("hyperfocal 50mm f/8 full-frame CoC < 12000", h3 < 12000, true);
assert("hyperfocal rejects zero focal length", hyperfocalDistance(0, 8, 0.029), NaN);
assert("hyperfocal rejects zero f-number", hyperfocalDistance(50, 0, 0.029), NaN);
assert("hyperfocal rejects zero CoC", hyperfocalDistance(50, 8, 0), NaN);

// --- depthOfField ---
// 50mm f/2 on full frame (36x24), focused at 2m (2000mm), 1500 lines resolution
var dof1 = depthOfField(50, 2, 2000, 36, 24, 1500);
assert("DoF 50mm f/2 at 2m near", dof1.near, 1914, 5);
assert("DoF 50mm f/2 at 2m far", dof1.far, 2094, 5);
assert("DoF 50mm f/2 at 2m total", dof1.total, 180, 5);
assert("DoF 50mm f/2 hyperfocal", dof1.hyperfocal, 43386, 50);
assert("DoF 50mm f/2 CoC", dof1.coc, 0.02884, 0.0001);

// Wide angle: 24mm f/11 on full frame, focused at 3m — far should be large
var dof2 = depthOfField(24, 11, 3000, 36, 24, 1500);
assert("DoF 24mm f/11 at 3m near < 3000", dof2.near < 3000, true);
assert("DoF 24mm f/11 at 3m far > 3000", dof2.far > 3000, true);

// Focus at hyperfocal or beyond → far = Infinity
var dof3 = depthOfField(50, 8, 11000, 36, 24, 1500);
assert("DoF focus beyond hyperfocal → far=∞", dof3.far, Infinity);
assert("DoF focus beyond hyperfocal → total=∞", dof3.total, Infinity);

// Invalid inputs
var dofBad = depthOfField(0, 8, 2000, 36, 24, 1500);
assert("DoF zero focal length → NaN", dofBad.near, NaN);

var dofBad2 = depthOfField(50, 8, 10, 36, 24, 1500);
assert("DoF focus distance <= focal length → NaN", dofBad2.near, NaN);

var dofBad3 = depthOfField(50, 8, 2000, 0, 24, 1500);
assert("DoF zero sensor width → NaN", dofBad3.near, NaN);

// --- formatDistance ---
assert("formatDistance mm", formatDistance(500), "500.0 mm");
assert("formatDistance meters", formatDistance(2500), "2.50 m");
assert("formatDistance Infinity", formatDistance(Infinity), "∞");
assert("formatDistance NaN", formatDistance(NaN), "—");
assert("formatDistance negative", formatDistance(-10), "—");

// --- formatCoC ---
assert("formatCoC 0.029mm", formatCoC(0.029), "29.0 µm");
assert("formatCoC zero", formatCoC(0), "—");
assert("formatCoC NaN", formatCoC(NaN), "—");

// --- parsePositiveNumber ---
assert("parsePositiveNumber '50'", parsePositiveNumber("50"), 50);
assert("parsePositiveNumber '2.8'", parsePositiveNumber("2.8"), 2.8);
assert("parsePositiveNumber '  100  '", parsePositiveNumber("  100  "), 100);
assert("parsePositiveNumber empty", parsePositiveNumber(""), NaN);
assert("parsePositiveNumber zero", parsePositiveNumber("0"), NaN);
assert("parsePositiveNumber negative", parsePositiveNumber("-5"), NaN);
assert("parsePositiveNumber junk", parsePositiveNumber("abc"), NaN);

// --- SENSOR_PRESETS ---
assert("SENSOR_PRESETS has entries", SENSOR_PRESETS.length > 0, true);
assert("first preset is Full Frame", SENSOR_PRESETS[0].width, 36);

console.log("\nResults: " + passed + " passed, " + failed + " failed");
if (failed > 0) process.exit(1);
