import { computeAspectRatio } from './aspectRatio.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string) {
  if (condition) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${label}`);
  }
}

function assertEqual(actual: unknown, expected: unknown, label: string) {
  const ok = actual === expected;
  if (ok) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// Standard video ratios
assertEqual(computeAspectRatio(1920, 1080), '16:9', '1080p → 16:9');
assertEqual(computeAspectRatio(3840, 2160), '16:9', '4K → 16:9');
assertEqual(computeAspectRatio(1280, 720), '16:9', '720p → 16:9');

// Vertical (9:16)
assertEqual(computeAspectRatio(1080, 1920), '9:16', 'vertical 1080×1920 → 9:16');
assertEqual(computeAspectRatio(2160, 3840), '9:16', 'vertical 4K → 9:16');

// Square (1:1)
assertEqual(computeAspectRatio(1080, 1080), '1:1', 'square 1080×1080 → 1:1');
assertEqual(computeAspectRatio(4096, 4096), '1:1', 'square 4096×4096 → 1:1');

// Other common ratios
assertEqual(computeAspectRatio(1920, 1200), '8:5', '1920×1200 → 8:5 (16:10 simplified)');
assertEqual(computeAspectRatio(1024, 768), '4:3', '1024×768 → 4:3');
assertEqual(computeAspectRatio(2560, 1080), '64:27', 'ultrawide 2560×1080 → 64:27');

// Minimal cases
assertEqual(computeAspectRatio(1, 1), '1:1', '1×1 → 1:1');
assertEqual(computeAspectRatio(16, 9), '16:9', '16×9 → 16:9');
assertEqual(computeAspectRatio(9, 16), '9:16', '9×16 → 9:16');

// Invalid inputs
assertEqual(computeAspectRatio(0, 1080), null, 'zero width → null');
assertEqual(computeAspectRatio(1920, 0), null, 'zero height → null');
assertEqual(computeAspectRatio(-1, 1080), null, 'negative width → null');
assertEqual(computeAspectRatio(1920, -1), null, 'negative height → null');
assertEqual(computeAspectRatio(1.5, 1080), null, 'float width → null');
assertEqual(computeAspectRatio(1920, 1.5), null, 'float height → null');
assertEqual(computeAspectRatio(NaN, 1080), null, 'NaN width → null');
assertEqual(computeAspectRatio(1920, NaN), null, 'NaN height → null');

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
