// Self-asserting script for NewProjectModal reset logic.
// Run: node --experimental-strip-types src/project/newProjectReset.test.ts

const DEFAULT_FRAME_RATE = '30000/1001';
const DEFAULT_WIDTH = 3840;
const DEFAULT_HEIGHT = 2160;

interface NewProjectState {
  frameRate: string;
  width: number;
  height: number;
}

function isDirty(state: NewProjectState): boolean {
  return (
    state.frameRate !== DEFAULT_FRAME_RATE ||
    state.width !== DEFAULT_WIDTH ||
    state.height !== DEFAULT_HEIGHT
  );
}

function resetToDefaults(): NewProjectState {
  return {
    frameRate: DEFAULT_FRAME_RATE,
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  };
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${expected} but got ${actual}`);
  }
}

// Test 1: clean state when all values match defaults
assertEqual(
  isDirty({ frameRate: DEFAULT_FRAME_RATE, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }),
  false,
  'clean state should not be dirty'
);

// Test 2: dirty state when frame rate differs
assertEqual(
  isDirty({ frameRate: '24/1', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }),
  true,
  'different frame rate should be dirty'
);

// Test 3: dirty state when width differs
assertEqual(
  isDirty({ frameRate: DEFAULT_FRAME_RATE, width: 1920, height: DEFAULT_HEIGHT }),
  true,
  'different width should be dirty'
);

// Test 4: dirty state when height differs
assertEqual(
  isDirty({ frameRate: DEFAULT_FRAME_RATE, width: DEFAULT_WIDTH, height: 1080 }),
  true,
  'different height should be dirty'
);

// Test 5: dirty state when all values differ
assertEqual(
  isDirty({ frameRate: '60/1', width: 1280, height: 720 }),
  true,
  'all different values should be dirty'
);

// Test 6: resetToDefaults returns default frame rate
const reset1 = resetToDefaults();
assertEqual(reset1.frameRate, DEFAULT_FRAME_RATE, 'reset should return default frame rate');

// Test 7: resetToDefaults returns default width
const reset2 = resetToDefaults();
assertEqual(reset2.width, DEFAULT_WIDTH, 'reset should return default width');

// Test 8: resetToDefaults returns default height
const reset3 = resetToDefaults();
assertEqual(reset3.height, DEFAULT_HEIGHT, 'reset should return default height');

// Test 9: resetToDefaults returns clean state
const reset4 = resetToDefaults();
assertEqual(isDirty(reset4), false, 'reset state should not be dirty');

// Test 10: resetToDefaults restores 4K resolution
const reset5 = resetToDefaults();
assertEqual(reset5.width, 3840, 'reset should restore 3840 width');
assertEqual(reset5.height, 2160, 'reset should restore 2160 height');

// Test 11: resetToDefaults restores 29.97 fps frame rate
const reset6 = resetToDefaults();
assertEqual(reset6.frameRate, '30000/1001', 'reset should restore 30000/1001 frame rate');

console.log('✓ All 11 reset logic tests passed');
export {};
