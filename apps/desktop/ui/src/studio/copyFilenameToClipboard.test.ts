import { copyFilenameToClipboard } from './MediaBin';

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL: ${label}`);
}

async function run() {
  const orig = navigator.clipboard;

  // clipboard unavailable
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  const unavailable = await copyFilenameToClipboard('clip.mp4');
  assert(unavailable.ok === false, 'returns ok:false when clipboard API unavailable');

  // clipboard writeText succeeds
  let written = '';
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (s: string) => { written = s; } },
    configurable: true,
  });
  const ok = await copyFilenameToClipboard('drone_shot.mp4');
  assert(ok.ok === true, 'returns ok:true on success');
  assert(written === 'drone_shot.mp4', 'passes exact filename to writeText');

  // clipboard writeText throws
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new Error('denied'); } },
    configurable: true,
  });
  const failed = await copyFilenameToClipboard('secret.mp4');
  assert(failed.ok === false, 'returns ok:false on writeText failure');

  // never returns filename data in result
  assert(!('filename' in ok), 'result contains no filename field');
  assert(!('filename' in failed), 'result contains no filename field on failure');

  Object.defineProperty(navigator, 'clipboard', { value: orig, configurable: true });
  console.log('copyFilenameToClipboard.test.ts passed (5/5)');
}

run();
