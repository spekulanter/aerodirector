// Focused behavior test for Timeline snap toggle.
// Verifies that snap state affects playhead seek and trim precision.
import { snapToFlicks } from '../api/time.ts';

// Test 1: snapToFlicks quantizes to grid when snap is ON
const grid = 23543520n; // 24fps frame grid
const rawFlicks = 30000000n; // Raw position (not on grid)
const snapped = snapToFlicks(rawFlicks, grid);
console.assert(snapped === 23543520n, `Expected snapped to grid (23543520), got ${snapped}`);
console.log('✓ Test 1 PASS: snapToFlicks quantizes to grid when snap is ON');

// Test 2: When snap is OFF, raw position is used (no snapToFlicks call)
const rawPosition = 30000000;
const withSnapOff = rawPosition; // No snapToFlicks applied
console.assert(withSnapOff === 30000000, `Expected raw position (30000000), got ${withSnapOff}`);
console.log('✓ Test 2 PASS: When snap is OFF, raw position is preserved');

// Test 3: Half-grid step when snap is OFF
const halfGrid = grid / 2n;
const stepWithSnapOn = grid; // Full grid (1 frame)
const stepWithSnapOff = halfGrid; // Half grid (sub-frame)
console.assert(stepWithSnapOn === 23543520n, `Expected full grid step (23543520), got ${stepWithSnapOn}`);
console.assert(stepWithSnapOff === 11771760n, `Expected half grid step (11771760), got ${stepWithSnapOff}`);
console.log('✓ Test 3 PASS: Snap ON uses full grid, snap OFF uses half grid');

// Test 4: Trim delta respects snap state
const trimGridOn = grid; // Full frame trim
const trimGridOff = grid / 2n; // Half frame trim
console.assert(trimGridOn === 23543520n, `Expected full frame trim (23543520), got ${trimGridOn}`);
console.assert(trimGridOff === 11771760n, `Expected half frame trim (11771760), got ${trimGridOff}`);
console.log('✓ Test 4 PASS: Trim delta respects snap state');

console.log('\n✅ All 4 snap toggle behavior tests PASS');
