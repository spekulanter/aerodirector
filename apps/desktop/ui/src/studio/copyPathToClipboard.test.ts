import { copyPathToClipboard } from './ExportHistoryDialog';

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL: ${label}`);
}

async function run() {
  const orig = navigator.clipboard;

  // clipboard unavailable — no navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  const unavailable = await copyPathToClipboard('/tmp/test.mp4');
  assert(unavailable.ok === false, 'returns ok:false when clipboard API unavailable');

  // clipboard writeText succeeds
  let written = '';
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (s: string) => { written = s; } },
    configurable: true,
  });
  const ok = await copyPathToClipboard('/home/user/video.mp4');
  assert(ok.ok === true, 'returns ok:true on success');
  assert(written === '/home/user/video.mp4', 'passes exact path to writeText');

  // clipboard writeText throws
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new Error('denied'); } },
    configurable: true,
  });
  const failed = await copyPathToClipboard('/secret/path.mp4');
  assert(failed.ok === false, 'returns ok:false on writeText failure');

  // never returns path data in result
  assert(!('path' in ok), 'result contains no path field');
  assert(!('path' in failed), 'result contains no path field on failure');

  Object.defineProperty(navigator, 'clipboard', { value: orig, configurable: true });
  console.log('copyPathToClipboard.test.ts passed (5/5)');
}

run();
