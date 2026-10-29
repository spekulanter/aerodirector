// Regression tests for notice lifetime, run against the same helper the
// store uses (noticeController.ts) with a fake scheduler, plus a wiring guard
// on store.tsx so cancellation cannot silently go back to an auto-dismiss.
// Self-asserting script, same convention as noticeText.test.ts.
// Run: node --experimental-strip-types src/project/noticeController.test.ts
import { cancelNoticeText, createNoticeController } from './noticeController.ts';
import type { NoticeScheduler } from './noticeController.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function harness() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const scheduler: NoticeScheduler = {
    set(fn, ms) {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear(h) {
      pending.delete(h as number);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...pending]) {
      if (t.at <= now) {
        pending.delete(id);
        t.fn();
      }
    }
  };
  const box: { notice: string | null } = { notice: null };
  const ctl = createNoticeController((t) => {
    box.notice = t;
  }, scheduler);
  return { ctl, box, advance, pendingCount: () => pending.size };
}

// Text.
assert(cancelNoticeText('open') === 'Open cancelled.', 'open text');
assert(cancelNoticeText('saveAs') === 'Save As cancelled.', 'saveAs text');

// Success notices auto-dismiss at 2 s.
{
  const h = harness();
  h.ctl.show('Saved.');
  assert(h.box.notice === 'Saved.', 'show sets text');
  h.advance(1999);
  assert(h.box.notice === 'Saved.', 'show still visible before 2 s');
  h.advance(1);
  assert(h.box.notice === null, 'show auto-dismisses at 2 s');
}

// Cancellation notices persist, for both kinds, and schedule no timer.
for (const kind of ['open', 'saveAs'] as const) {
  const h = harness();
  h.ctl.cancelled(kind);
  assert(h.box.notice === cancelNoticeText(kind), `${kind} cancel sets text`);
  assert(h.pendingCount() === 0, `${kind} cancel schedules no dismiss timer`);
  h.advance(60_000);
  assert(h.box.notice === cancelNoticeText(kind), `${kind} cancel persists`);
  h.ctl.clear(); // what run() does at the start of the next action
  assert(h.box.notice === null, `${kind} cancel cleared by next action`);
}

// Open and Save As cancellation have identical lifetime.
{
  const a = harness();
  const b = harness();
  a.ctl.cancelled('open');
  b.ctl.cancelled('saveAs');
  assert(a.pendingCount() === b.pendingCount(), 'open/saveAs cancel schedule the same timers');
}

// A persistent notice replacing a transient one must not be blanked by the
// stale timer (e.g. "Saved." then Save As cancelled).
{
  const h = harness();
  h.ctl.show('Saved.');
  h.ctl.cancelled('saveAs');
  h.advance(5000);
  assert(h.box.notice === 'Save As cancelled.', 'stale success timer cannot blank cancellation');
}

// A newer transient notice replaces an older one's timer.
{
  const h = harness();
  h.ctl.show('Saved.');
  h.advance(1500);
  h.ctl.show('Saved As.');
  h.advance(1000);
  assert(h.box.notice === 'Saved As.', 'older timer cancelled by newer notice');
  h.advance(1000);
  assert(h.box.notice === null, 'newer notice dismisses on its own schedule');
}

// --- Store wiring guard ---
// The store is a React hook and cannot run under plain node, so assert its
// source routes every cancellation through notices.cancelled() and never
// through the auto-dismissing notices.show()/setNotice with cancel text.
// Non-literal specifier: the UI tsconfig has no @types/node.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync(url: URL, encoding: string): string;
};
const src = readFileSync(new URL('./store.tsx', import.meta.url), 'utf8');
const count = (re: RegExp) => (src.match(re) ?? []).length;
assert(count(/notices\.cancelled\('open'\)/g) === 2, "store: Open cancel (native + demo) uses notices.cancelled('open')");
assert(count(/notices\.cancelled\('saveAs'\)/g) === 1, "store: Save As cancel uses notices.cancelled('saveAs')");
assert(!/notices\.show\([^)]*cancel/i.test(src), 'store: no cancel text through notices.show');
assert(!/setNotice\(\s*['"`][^'"`]*cancel/i.test(src), 'store: no raw cancel text via setNotice');
assert(count(/notices\.show\(saveSuccessNoticeText\(/g) === 2, 'store: save/saveAs success still transient');

console.log('noticeController.test.ts: all checks passed');
