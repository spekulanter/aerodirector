// Focused checks for the Studio -> One Tap / Regenerate route. Self-asserting
// script, same convention as ./inspectorAudioDedup.test.ts.
// Run: node --experimental-strip-types src/studio/oneTapRoute.test.ts
//  or: node --test src/studio/oneTapRoute.test.ts
//
// This package has no DOM/React harness, so the route is checked where it is
// actually defined — in the sources — rather than with a new test stack:
//   1. Inspector renders the One Tap action *outside* the `clip ? ... : ...`
//      ternary, i.e. in the shared footer both render branches (selected clip
//      and no clip) fall through to, and wires it to the onOneTap prop only.
//   2. Studio passes onOneTap={() => setScreen('OneTap')} — the sole outgoing
//      edge — on the project-open path only, with no project lifecycle call
//      (close/open/new/save/refresh) anywhere on that path.
//   3. Navigation is shell-local screen state under ProjectProvider/JobProvider
//      that stay mounted, so project/session/revision, unsaved state,
//      protection, pins and job state survive the switch.
function assert(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Node's type strip needs no @types/node, which this package does not ship;
// resolve fs through a non-literal specifier and assert the shape we use.
const nodeFsSpecifier: string = 'node:fs';
const fsModule: unknown = await import(nodeFsSpecifier);
const { readFileSync } = fsModule as {
  readFileSync(path: string | URL, encoding: 'utf8'): string;
};

function readSource(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

// End offset (exclusive) of the balanced {...} block starting at `start`,
// skipping string literals and comments so braces inside them don't count.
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

// Offset of the first column-0 declaration after `start` (the component's
// closing brace is not one), i.e. where the component's source ends.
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

// --- 1. Inspector exposes the action in both render branches --------------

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
  /onOneTap:\s*\(\)\s*=>\s*void/.test(inspectorBody),
  'InspectorProps declares onOneTap: () => void',
);
assert(
  inspectorBody.includes('{ clip, onExport, onQuickAdjust, onOneTap, onImport, disabled }'),
  'Inspector destructures onOneTap',
);

const ternaryStart = inspectorBody.indexOf('{clip ? (');
assert(ternaryStart !== -1, 'Inspector keeps its two render branches (clip ? ... : ...)');
const ternaryEnd = findBlockEnd(inspectorBody, ternaryStart);
assert(ternaryEnd > ternaryStart, 'clip ternary block closes');
const ternaryRegion = inspectorBody.slice(ternaryStart, ternaryEnd);
assert(ternaryRegion.includes('AudioSection'), 'selected-clip branch captured');
assert(ternaryRegion.includes('Select a clip'), 'no-clip branch captured');

const tapLabel = '>One Tap / Regenerate<';
const tapCount = inspectorBody.split(tapLabel).length - 1;
assert(tapCount === 1, `exactly one One Tap button in Inspector (found ${tapCount})`);
assert(
  !ternaryRegion.includes('One Tap'),
  'One Tap is not inside only one branch of the clip ternary',
);
const tapIdx = inspectorBody.indexOf(tapLabel);
assert(
  tapIdx > ternaryEnd,
  'One Tap sits in the shared footer after the ternary, so both branches render it',
);

const buttonStart = inspectorBody.lastIndexOf('<Button', tapIdx);
assert(buttonStart !== -1, 'One Tap is a Button');
const tapOpenTag = inspectorBody.slice(buttonStart, tapIdx + 1);
assert(
  tapOpenTag.includes('onClick={onOneTap}'),
  'One Tap button invokes exactly the onOneTap prop',
);
// Main's current Inspector gates One Tap / Regenerate on `disabled` (the
// regenerate flow must not start over a command in flight).
assert(
  tapOpenTag.includes('disabled={disabled}'),
  'One Tap / Regenerate button is gated by the Inspector disabled prop',
);

// --- 2. Studio wires it through to setScreen('OneTap') --------------------

const studio = readSource('../screens/Studio.tsx');
const studioStart = studio.indexOf('export function Studio');
assert(studioStart !== -1, 'Studio component found');
const studioEnd = findComponentEnd(studio, studioStart);

assert(
  studio.includes(`onOneTap={() => setScreen('OneTap')}`),
  "Studio passes onOneTap={() => setScreen('OneTap')} to Inspector",
);
const inspectorUsages = studio.split('<Inspector').length - 1;
assert(inspectorUsages === 1, `exactly one Inspector usage in Studio (found ${inspectorUsages})`);
const oneTapSwitches = studio.split(`setScreen('OneTap')`).length - 1;
assert(
  oneTapSwitches === 1,
  `Studio has exactly one setScreen('OneTap') edge (found ${oneTapSwitches})`,
);

const nullBranchStart = studio.indexOf('if (state === null) {');
assert(nullBranchStart !== -1, 'Studio keeps its no-project branch');
const nullBrace = studio.indexOf('{', nullBranchStart);
const nullBranchEnd = findBlockEnd(studio, nullBrace);
const nullBranch = studio.slice(nullBranchStart, nullBranchEnd);
assert(nullBranch.includes('Open Project'), 'no-project branch captured');
assert(
  !nullBranch.includes('OneTap') && !nullBranch.includes('One Tap'),
  'the route is absent without a project (project-open Studio only)',
);

const inspectorIdx = studio.indexOf('<Inspector');
assert(
  inspectorIdx > nullBranchEnd,
  'Inspector (and the One Tap action) renders only after the no-project early return',
);
const openPath = studio.slice(nullBranchEnd, studioEnd);
assert(
  !/closeProject|openProject|newProject|save\(|refresh\(/.test(openPath),
  'the project-open path performs no project lifecycle call (no close/reopen/reset)',
);

// --- 3. Navigation preserves project/session/job state --------------------

const app = readSource('../App.tsx');
assert(
  /const \[screen, setScreen\] = useState<Screen>/.test(app),
  'screen navigation is shell-local state, not a project command',
);
const providerIdx = app.indexOf('<ProjectProvider>');
const jobProviderIdx = app.indexOf('<JobProvider>');
const shellIdx = app.indexOf('<Shell />');
assert(providerIdx !== -1 && jobProviderIdx !== -1 && shellIdx !== -1, 'providers found');
assert(
  providerIdx < shellIdx && jobProviderIdx < shellIdx,
  'ProjectProvider and JobProvider wrap Shell, so they stay mounted across screens',
);
assert(
  app.indexOf('</ProjectProvider>') > shellIdx && app.indexOf('</JobProvider>') > shellIdx,
  'a screen switch unmounts neither provider (state, session, jobs survive)',
);
assert(
  app.includes(`screen === 'OneTap' && <OneTap setScreen={setScreen} />`),
  'OneTap mounts inside the same providers',
);

const screenTypes = readSource('../screens/types.ts');
const screenLine = screenTypes.split('\n').find((l) => l.includes('export type Screen')) ?? '';
assert(screenLine.includes(`'OneTap'`), 'OneTap is a member of the Screen union');

console.log('oneTapRoute.test.ts: all checks passed.');
