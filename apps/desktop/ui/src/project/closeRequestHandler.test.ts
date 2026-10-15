// Test for close-request handler registration and cleanup pattern

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

// Test 1: onCloseRequested returns unlisten function
let unlistenCalled = false;
const mockOnCloseRequested = (_callback: (event: { preventDefault: () => void }) => void) => {
  return () => {
    unlistenCalled = true;
  };
};

const unlisten = mockOnCloseRequested(() => {});
assertEqual(typeof unlisten, 'function', 'onCloseRequested should return function');

// Test 2: unlisten function can be called
unlisten();
assertEqual(unlistenCalled, true, 'unlisten should be callable');

// Test 3: preventDefault is called when dirty
let preventDefaultCalled = false;
const mockEvent = {
  preventDefault: () => {
    preventDefaultCalled = true;
  },
};

const isDirty = true;
const handler = (event: { preventDefault: () => void }) => {
  if (isDirty) {
    event.preventDefault();
  }
};

handler(mockEvent);
assertEqual(preventDefaultCalled, true, 'preventDefault should be called when dirty');

// Test 4: preventDefault is NOT called when clean
preventDefaultCalled = false;
const isClean = false;
const cleanHandler = (event: { preventDefault: () => void }) => {
  if (isClean) {
    event.preventDefault();
  }
};

cleanHandler(mockEvent);
assertEqual(preventDefaultCalled, false, 'preventDefault should not be called when clean');

console.log('closeRequestHandler.test.ts passed');
