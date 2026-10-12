// Focused checks for the MediaBin Import discoverability wiring. Self-asserting
// script, same convention as ./oneTapRoute.test.ts.
// Run: node --experimental-strip-types src/studio/mediabinImportRoute.test.ts
//  or: node --test src/studio/mediabinImportRoute.test.ts
//
// This package has no DOM/React harness, so the route is checked where it is
// actually defined — in the sources — rather than with a new test stack:
//   1. MediaBin accepts onImport and importDisabled props and renders Import
//      buttons in both the header (always visible) and empty state.
//   2. Both buttons respect the importDisabled gate.
//   3. Studio passes onImport={handleImport} and importDisabled={busy || generationBusy}
//      to MediaBin, where handleImport checks !busy && !generationBusy.
//   4. Inspector's Import button also respects the disabled gate.
function assert(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const nodeFsSpecifier: string = 'node:fs';
const fsModule: unknown = await import(nodeFsSpecifier);
const { readFileSync } = fsModule as {
  readFileSync(path: string | URL, encoding: 'utf8'): string;
};

function readSource(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

function findBlockEnd(src: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i += 1;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return -1;
}

function findComponentEnd(src: string, start: number): number {
  let idx = start;
  let first = true;
  while (idx < src.length) {
    const nl = src.indexOf('\n', idx);
    const lineEnd = nl === -1 ? src.length : nl;
    const line = src.slice(idx, lineEnd);
    if (!first && /^[A-Za-z/]/.test(line)) return idx;
    first = false;
    if (nl === -1) break;
    idx = nl + 1;
  }
  return src.length;
}

// --- 1. MediaBin accepts Import props and renders buttons -----------------

const mediaBin = readSource('./MediaBin.tsx');
const mediaBinStart = mediaBin.indexOf('interface MediaBinProps');
assert(mediaBinStart !== -1, 'MediaBin props interface found');
const mediaBinFnStart = mediaBin.indexOf('export function MediaBin');
assert(mediaBinFnStart !== -1, 'MediaBin component found');
const mediaBinBody = mediaBin.slice(
  mediaBinStart,
  findComponentEnd(mediaBin, mediaBinFnStart),
);

assert(
  /onImport\?:\s*\(\)\s*=>\s*void/.test(mediaBinBody),
  'MediaBinProps declares optional onImport: () => void',
);
assert(
  /importDisabled\?:\s*boolean/.test(mediaBinBody),
  'MediaBinProps declares optional importDisabled: boolean',
);
assert(
  mediaBinBody.includes('{ media, thumbnails = [], selectedId, onPick, onImport, importDisabled }'),
  'MediaBin destructures onImport and importDisabled',
);

assert(
  mediaBin.includes("import { Button } from '../components/Button'"),
  'MediaBin imports Button component',
);

const headerImportIdx = mediaBinBody.indexOf('>Import<');
assert(headerImportIdx !== -1, 'MediaBin header has Import button');
const emptyImportIdx = mediaBinBody.indexOf('>Import Media<');
assert(emptyImportIdx !== -1, 'MediaBin empty state has Import Media button');

const headerButtonStart = mediaBinBody.lastIndexOf('<Button', headerImportIdx);
const headerButtonTag = mediaBinBody.slice(headerButtonStart, headerImportIdx + 1);
assert(
  headerButtonTag.includes('onClick={onImport}'),
  'header Import button invokes onImport',
);
assert(
  headerButtonTag.includes('disabled={importDisabled}'),
  'header Import button respects importDisabled gate',
);

const emptyButtonStart = mediaBinBody.lastIndexOf('<Button', emptyImportIdx);
const emptyButtonTag = mediaBinBody.slice(emptyButtonStart, emptyImportIdx + 1);
assert(
  emptyButtonTag.includes('onClick={onImport}'),
  'empty state Import Media button invokes onImport',
);
assert(
  emptyButtonTag.includes('disabled={importDisabled}'),
  'empty state Import Media button respects importDisabled gate',
);

assert(
  mediaBinBody.includes('{onImport && ('),
  'Import buttons are conditionally rendered only when onImport is provided',
);

// --- 2. Studio wires Import through to MediaBin with gates ----------------

const studio = readSource('../screens/Studio.tsx');
const studioStart = studio.indexOf('export function Studio');
assert(studioStart !== -1, 'Studio component found');
const studioEnd = findComponentEnd(studio, studioStart);
const studioBody = studio.slice(studioStart, studioEnd);

assert(
  studioBody.includes('const handleImport = () => {'),
  'Studio defines handleImport function',
);
assert(
  studioBody.includes('if (!busy && !generationBusy) {') &&
  studioBody.includes("setScreen('Import')"),
  'handleImport checks !busy && !generationBusy before navigating',
);

const mediaBinUsageIdx = studioBody.indexOf('<MediaBin');
assert(mediaBinUsageIdx !== -1, 'Studio uses MediaBin');
const mediaBinUsageEnd = studioBody.indexOf('/>', mediaBinUsageIdx);
const mediaBinUsage = studioBody.slice(mediaBinUsageIdx, mediaBinUsageEnd);

assert(
  mediaBinUsage.includes('onImport={handleImport}'),
  'Studio passes onImport={handleImport} to MediaBin',
);
assert(
  mediaBinUsage.includes('importDisabled={busy || generationBusy}'),
  'Studio passes importDisabled={busy || generationBusy} to MediaBin',
);

// --- 3. Inspector's Import button also respects the disabled gate ---------

const inspector = readSource('./Inspector.tsx');
const inspectorStart = inspector.indexOf('interface InspectorProps');
assert(inspectorStart !== -1, 'Inspector props interface found');
const inspectorFnStart = inspector.indexOf('export function Inspector');
assert(inspectorFnStart !== -1, 'Inspector component found');
const inspectorBody = inspector.slice(
  inspectorStart,
  findComponentEnd(inspector, inspectorFnStart),
);

assert(
  /onImport:\s*\(\)\s*=>\s*void/.test(inspectorBody),
  'InspectorProps declares onImport: () => void',
);
assert(
  /disabled:\s*boolean/.test(inspectorBody),
  'InspectorProps declares disabled: boolean',
);

const inspectorImportIdx = inspectorBody.indexOf('>Import Media<');
assert(inspectorImportIdx !== -1, 'Inspector has Import Media button');
const inspectorButtonStart = inspectorBody.lastIndexOf('<Button', inspectorImportIdx);
const inspectorButtonTag = inspectorBody.slice(inspectorButtonStart, inspectorImportIdx + 1);
assert(
  inspectorButtonTag.includes('onClick={onImport}'),
  'Inspector Import Media button invokes onImport',
);
assert(
  inspectorButtonTag.includes('disabled={disabled}'),
  'Inspector Import Media button respects disabled gate',
);

// --- 4. Studio passes the same gate to Inspector --------------------------

const inspectorUsageIdx = studioBody.indexOf('<Inspector');
assert(inspectorUsageIdx !== -1, 'Studio uses Inspector');
const inspectorUsageEnd = studioBody.indexOf('/>', inspectorUsageIdx);
const inspectorUsage = studioBody.slice(inspectorUsageIdx, inspectorUsageEnd);

assert(
  inspectorUsage.includes('onImport={handleImport}'),
  'Studio passes onImport={handleImport} to Inspector',
);
assert(
  inspectorUsage.includes('disabled={busy || generationBusy}'),
  'Studio passes disabled={busy || generationBusy} to Inspector',
);

console.log('mediabinImportRoute.test.ts: all checks passed.');
