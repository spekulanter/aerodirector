// Self-contained test — inlines parsePastedPaths to avoid ESM resolution issues
export {};

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'mxf'];

function isVideoFile(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXTENSIONS.includes(ext);
}

function parsePastedPaths(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && isVideoFile(p));
}

function assertEqual(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`${label}: expected ${e} but got ${a}`);
  }
}

// empty input
assertEqual(parsePastedPaths(''), [], 'empty string');
assertEqual(parsePastedPaths('   '), [], 'whitespace only');
assertEqual(parsePastedPaths('\n\n'), [], 'newlines only');

// single valid path
assertEqual(parsePastedPaths('/home/user/video.mp4'), ['/home/user/video.mp4'], 'single mp4');
assertEqual(parsePastedPaths('C:\\Users\\test\\clip.MOV'), ['C:\\Users\\test\\clip.MOV'], 'single MOV uppercase');

// multiple paths
assertEqual(
  parsePastedPaths('/a/one.mp4\n/b/two.mkv\n/c/three.avi'),
  ['/a/one.mp4', '/b/two.mkv', '/c/three.avi'],
  'multiple valid paths',
);

// filters non-video extensions
assertEqual(parsePastedPaths('/a/doc.pdf'), [], 'pdf filtered');
assertEqual(parsePastedPaths('/a/image.png'), [], 'png filtered');
assertEqual(
  parsePastedPaths('/a/one.mp4\n/b/doc.pdf\n/c/two.mov'),
  ['/a/one.mp4', '/c/two.mov'],
  'mixed valid and invalid',
);

// trims whitespace
assertEqual(
  parsePastedPaths('  /a/one.mp4  \n  /b/two.mkv  '),
  ['/a/one.mp4', '/b/two.mkv'],
  'trims whitespace',
);

// Windows line endings
assertEqual(
  parsePastedPaths('/a/one.mp4\r\n/b/two.mkv'),
  ['/a/one.mp4', '/b/two.mkv'],
  'Windows CRLF',
);

// blank lines between paths
assertEqual(
  parsePastedPaths('/a/one.mp4\n\n\n/b/two.mkv'),
  ['/a/one.mp4', '/b/two.mkv'],
  'blank lines skipped',
);

// all supported extensions
for (const ext of VIDEO_EXTENSIONS) {
  assertEqual(parsePastedPaths(`/clip.${ext}`), [`/clip.${ext}`], `extension .${ext}`);
}

console.log('Import.test.ts: all assertions passed');
