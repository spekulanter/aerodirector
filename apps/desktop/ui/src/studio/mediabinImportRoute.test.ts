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

// Balanced-brace block end (exclusive), skipping string literals and comments.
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

// Independently extract each {onImport && (...)} guard block and assert each
// contains its own <Button> with the correct onClick and disabled wiring.
const onImportGuards: string[] = [];
let guardSearchFrom = 0;
while (true) {
  const guardIdx = mediaBinBody.indexOf('{onImport && (', guardSearchFrom);
  if (guardIdx === -1) break;
  const parenIdx = mediaBinBody.indexOf('(', guardIdx + '{onImport && '.length);
  const guardEnd = findBlockEnd(mediaBinBody, parenIdx);
  assert(guardEnd > guardIdx, `onImport guard block closes (from offset ${guardIdx})`);
  onImportGuards.push(mediaBinBody.slice(guardIdx, guardEnd));
  guardSearchFrom = guardEnd;
}
assert(
  onImportGuards.length === 2,
  `exactly two independent {onImport && (...)} guard blocks (found ${onImportGuards.length})`,
);

// Each guard block must contain exactly one <Button> with the right wiring.
for (let i = 0; i < onImportGuards.length; i++) {
  const block = onImportGuards[i];
  const buttonCount = block.split('<Button').length - 1;
  assert(
    buttonCount === 1,
    `onImport guard #${i + 1} contains exactly one <Button> (found ${buttonCount})`,
  );
  assert(
    block.includes('onClick={onImport}'),
    `onImport guard #${i + 1} wires onClick={onImport}`,
  );
  assert(
    block.includes('disabled={importDisabled}'),
    `onImport guard #${i + 1} wires disabled={importDisabled}`,
  );
}

// Distinguish the two blocks by their label so each is independently identified.
const headerGuard = onImportGuards.find((b) => b.includes('>Import<'));
const emptyGuard = onImportGuards.find((b) => b.includes('>Import Media<'));
assert(!!headerGuard, 'header guard block contains the Import button');
assert(!!emptyGuard, 'empty-state guard block contains the Import Media button');
assert(
  headerGuard !== emptyGuard,
  'header and empty-state Import buttons are in separate guard blocks (independently wired)',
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

// Extract handleImport's own function body and prove the guard + navigation
// live *inside* it, not merely somewhere in Studio.
const handleImportDecl = 'const handleImport = () => {';
const handleImportIdx = studioBody.indexOf(handleImportDecl);
assert(handleImportIdx !== -1, 'handleImport declaration found in Studio body');
const handleImportBodyStart = studioBody.indexOf('{', handleImportIdx);
const handleImportBodyEnd = findBlockEnd(studioBody, handleImportBodyStart);
assert(handleImportBodyEnd > handleImportBodyStart, 'handleImport body closes');
const handleImportBody = studioBody.slice(handleImportBodyStart, handleImportBodyEnd);

assert(
  handleImportBody.includes('if (!busy && !generationBusy)'),
  'handleImport body contains the !busy && !generationBusy guard',
);
assert(
  handleImportBody.includes("setScreen('Import')"),
  "handleImport body contains setScreen('Import') navigation",
);

// Prove the guard wraps the navigation (guard opens a block that contains the
// setScreen call), not just that both strings happen to appear in the function.
const guardIdxInHandler = handleImportBody.indexOf('if (!busy && !generationBusy)');
const guardBraceInHandler = handleImportBody.indexOf('{', guardIdxInHandler);
const guardBlockEndInHandler = findBlockEnd(handleImportBody, guardBraceInHandler);
assert(guardBlockEndInHandler > guardBraceInHandler, 'guard block closes inside handleImport');
const guardBlockInHandler = handleImportBody.slice(guardBraceInHandler, guardBlockEndInHandler);
assert(
  guardBlockInHandler.includes("setScreen('Import')"),
  "setScreen('Import') is inside the if (!busy && !generationBusy) block within handleImport",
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
