// Boundary tests for dimension validation (width/height must be u32 positive integers).
// Run: node --experimental-strip-types src/project/dimensionValidation.test.ts
import { isValidDimension } from './dimensionValidation.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- Accepted boundary values ---

// minimum valid: 1×1
assert(isValidDimension(1, 1) === true, '1×1 accepted');

// maximum valid: u32 max (4294967295) for both dimensions
assert(isValidDimension(4294967295, 4294967295) === true, '4294967295×4294967295 accepted');

// mixed boundaries: min width, max height
assert(isValidDimension(1, 4294967295) === true, '1×4294967295 accepted');

// mixed boundaries: max width, min height
assert(isValidDimension(4294967295, 1) === true, '4294967295×1 accepted');

// typical 4K resolution
assert(isValidDimension(3840, 2160) === true, '3840×2160 accepted');

// --- Rejected: zero ---

assert(isValidDimension(0, 1) === false, '0 width rejected');
assert(isValidDimension(1, 0) === false, '0 height rejected');
assert(isValidDimension(0, 0) === false, '0×0 rejected');

// --- Rejected: non-integers ---

assert(isValidDimension(1.5, 1) === false, 'fractional width rejected');
assert(isValidDimension(1, 1.5) === false, 'fractional height rejected');
assert(isValidDimension(1.5, 1.5) === false, 'both fractional rejected');
assert(isValidDimension(NaN, 1) === false, 'NaN width rejected');
assert(isValidDimension(1, NaN) === false, 'NaN height rejected');
assert(isValidDimension(Infinity, 1) === false, 'Infinity width rejected');
assert(isValidDimension(1, Infinity) === false, 'Infinity height rejected');
assert(isValidDimension(-Infinity, 1) === false, '-Infinity width rejected');

// --- Rejected: above u32 max ---

assert(isValidDimension(4294967296, 1) === false, '4294967296 width rejected');
assert(isValidDimension(1, 4294967296) === false, '4294967296 height rejected');
assert(isValidDimension(4294967296, 4294967296) === false, 'both 4294967296 rejected');

// --- Rejected: negative ---

assert(isValidDimension(-1, 1) === false, 'negative width rejected');
assert(isValidDimension(1, -1) === false, 'negative height rejected');

console.log('dimensionValidation.test.ts: ok');
