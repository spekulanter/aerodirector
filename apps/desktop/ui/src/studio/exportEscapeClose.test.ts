import { handleExportDialogKey } from './exportEscapeClose.ts';

let pass = 0;
let fail = 0;

function assert(cond: boolean, label: string) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.error(`  FAIL ${label}`); }
}

function makeKeyEvent(key: string): KeyboardEvent {
  let prevented = false;
  return { key, preventDefault: () => { prevented = true; }, _prevented: () => prevented } as unknown as KeyboardEvent & { _prevented: () => boolean };
}

// 1. Escape calls onClose when canClose is true
{
  let called = false;
  const ev = makeKeyEvent('Escape');
  handleExportDialogKey(ev, true, () => { called = true; });
  assert(called, 'Escape + canClose=true calls onClose');
  assert((ev as any)._prevented(), 'Escape + canClose=true calls preventDefault');
}

// 2. Escape does NOT call onClose when canClose is false (export running)
{
  let called = false;
  const ev = makeKeyEvent('Escape');
  handleExportDialogKey(ev, false, () => { called = true; });
  assert(!called, 'Escape + canClose=false does NOT call onClose');
  assert(!(ev as any)._prevented(), 'Escape + canClose=false does NOT call preventDefault');
}

// 3. Non-Escape keys are ignored
{
  let called = false;
  const ev = makeKeyEvent('Enter');
  handleExportDialogKey(ev, true, () => { called = true; });
  assert(!called, 'Enter key does NOT call onClose');
  assert(!(ev as any)._prevented(), 'Enter key does NOT call preventDefault');
}

// 4. Other common keys are ignored
for (const key of ['a', ' ', 'Tab', 'ArrowDown']) {
  let called = false;
  const ev = makeKeyEvent(key);
  handleExportDialogKey(ev, true, () => { called = true; });
  assert(!called, `${key} key does NOT call onClose`);
}

console.log(`\nexportEscapeClose: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);

export {};
