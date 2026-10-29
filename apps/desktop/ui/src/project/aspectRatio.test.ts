// Pure-model tests for aspect-ratio computation.
// Run: node --experimental-strip-types src/project/aspectRatio.test.ts
import { computeAspectRatio, gcd } from './aspectRatio.ts';

export {};

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- gcd ---

{
  assert(gcd(1, 1) === 1, 'gcd(1,1) = 1');
  assert(gcd(7, 13) === 1, 'gcd(7,13) = 1 (coprime)');
  assert(gcd(100, 50) === 50, 'gcd(100,50) = 50');
  assert(gcd(0, 5) === 5, 'gcd(0,5) = 5');
  assert(gcd(5, 0) === 5, 'gcd(5,0) = 5');
  assert(gcd(16, 9) === 1, 'gcd(16,9) = 1 (already reduced)');
  assert(gcd(48, 18) === 6, 'gcd(48,18) = 6');
}

// --- computeAspectRatio: standard presets ---

{
  assert(computeAspectRatio(3840, 2160) === '16:9', '4K → 16:9');
  assert(computeAspectRatio(1920, 1080) === '16:9', '1080p → 16:9');
  assert(computeAspectRatio(1280, 720) === '16:9', '720p → 16:9');
  assert(computeAspectRatio(2560, 1440) === '16:9', '1440p → 16:9');
}

// --- computeAspectRatio: other common ratios ---

{
  assert(computeAspectRatio(1920, 1200) === '8:5', '1920×1200 → 8:5 (16:10)');
  assert(computeAspectRatio(1024, 768) === '4:3', '1024×768 → 4:3');
  assert(computeAspectRatio(2048, 1536) === '4:3', '2048×1536 → 4:3');
  assert(computeAspectRatio(1080, 1920) === '9:16', '1080×1920 → 9:16 (portrait)');
  assert(computeAspectRatio(1080, 1080) === '1:1', '1080×1080 → 1:1 (square)');
}

// --- computeAspectRatio: edge cases ---

{
  assert(computeAspectRatio(1, 1) === '1:1', '1×1 → 1:1');
  assert(computeAspectRatio(1920, 1) === '1920:1', '1920×1 → 1920:1 (degenerate)');
  assert(computeAspectRatio(7, 13) === '7:13', '7×13 → 7:13 (coprime)');
}

// --- computeAspectRatio: invalid inputs ---

{
  assert(computeAspectRatio(0, 1080) === '', 'zero width → empty');
  assert(computeAspectRatio(1920, 0) === '', 'zero height → empty');
  assert(computeAspectRatio(-1, 1080) === '', 'negative width → empty');
  assert(computeAspectRatio(1920, -1) === '', 'negative height → empty');
  assert(computeAspectRatio(19.5, 1080) === '', 'float width → empty');
  assert(computeAspectRatio(1920, 10.8) === '', 'float height → empty');
  assert(computeAspectRatio(NaN, 1080) === '', 'NaN width → empty');
  assert(computeAspectRatio(1920, NaN) === '', 'NaN height → empty');
  assert(computeAspectRatio(Infinity, 1080) === '', 'Infinity width → empty');
}

// --- computeAspectRatio: equivalent ratios produce same string ---

{
  const a = computeAspectRatio(1920, 1080);
  const b = computeAspectRatio(3840, 2160);
  const c = computeAspectRatio(1280, 720);
  assert(a === b, '1080p and 4K share same ratio string');
  assert(b === c, '4K and 720p share same ratio string');
  assert(a === '16:9', 'all 16:9 presets produce "16:9"');
}

console.log('aspectRatio.test.ts: all invariants PASS');
