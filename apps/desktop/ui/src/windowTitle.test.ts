// Focused checks for the dynamic window-title pure function.
// Self-asserting script, same convention as saveShortcut.test.ts.
// Run: node --experimental-strip-types --test src/windowTitle.test.ts
import { computeWindowTitle } from './windowTitle.ts';

function assertEqual(actual: string, expected: string, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  }
}

// No project open → bare brand
assertEqual(computeWindowTitle(null, false), 'AeroDirector', 'no project, clean → AeroDirector');
assertEqual(computeWindowTitle(null, true), 'AeroDirector', 'no project, dirty → AeroDirector (dirty ignored)');

// Open project, clean → filename — brand
assertEqual(
  computeWindowTitle('my_project.json', false),
  'my_project.json — AeroDirector',
  'open project clean → filename — AeroDirector',
);

// Open project, dirty → filename • unsaved — brand
assertEqual(
  computeWindowTitle('my_project.json', true),
  'my_project.json • unsaved — AeroDirector',
  'open project dirty → filename • unsaved — AeroDirector',
);

// Filename with path separators already stripped by caller; verify passthrough
assertEqual(
  computeWindowTitle('deep.json', false),
  'deep.json — AeroDirector',
  'short filename passthrough',
);

// Empty string treated as no project
assertEqual(computeWindowTitle('', false), 'AeroDirector', 'empty filename → AeroDirector');

// Save As path change: new filename appears in title
assertEqual(
  computeWindowTitle('renamed.json', false),
  'renamed.json — AeroDirector',
  'saveAs new filename reflected in title',
);

// Transition from dirty to clean after save
assertEqual(
  computeWindowTitle('project.json', false),
  'project.json — AeroDirector',
  'after save (dirty→clean) title drops unsaved marker',
);

// Transition from clean to dirty after edit
assertEqual(
  computeWindowTitle('project.json', true),
  'project.json • unsaved — AeroDirector',
  'after edit (clean→dirty) title gains unsaved marker',
);

// Close project: filename goes back to null
assertEqual(
  computeWindowTitle(null, false),
  'AeroDirector',
  'close project → bare brand',
);

console.log('windowTitle.test.ts passed');
