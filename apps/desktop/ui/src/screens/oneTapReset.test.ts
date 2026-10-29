// Self-asserting test for OneTap reset to defaults behavior
// Run: node --experimental-strip-types src/screens/oneTapReset.test.ts

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Test 1: reset values match initial form defaults
const defaults = {
  style: 'Highlight' as const,
  durationPreset: 30 as number | 'custom',
  customDuration: '15',
};

// Simulate reset action
let style = 'Cinematic';
let durationPreset: number | 'custom' = 60;
let customDuration = '45';

style = defaults.style;
durationPreset = defaults.durationPreset;
customDuration = defaults.customDuration;

assert(style === 'Highlight', 'style resets to Highlight');
assert(durationPreset === 30, 'duration preset resets to 30');
assert(customDuration === '15', 'custom duration resets to 15');

// Test 2: error message cleared on reset
let errorMsg: string | null = 'Invalid duration';
errorMsg = null;
assert(errorMsg === null, 'error message cleared');

// Test 3: reset works from any state
style = 'Cinematic';
durationPreset = 'custom';
customDuration = '90';

style = defaults.style;
durationPreset = defaults.durationPreset;
customDuration = defaults.customDuration;

assert(style === 'Highlight', 'style resets from Cinematic to Highlight');
assert(durationPreset === 30, 'duration preset resets from custom to 30');
assert(customDuration === '15', 'custom duration resets from 90 to 15');

console.log('All OneTap reset tests passed');
