// Offline suite for scripts/b66/parse-run.mjs: the driver a reviewer actually
// invokes. Run with:  node --test scripts/b66/parse-run.test.mjs
// These tests assert the exit code IS the verdict, that the script digest is
// recomputed from the file on disk rather than trusted from the log, and that a
// single arm cannot claim the PR #66 differential.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATUS } from './verdict.mjs';
import { BASE, HEAD, PORT, ROOT, goodRun, expectations, disabledAll } from './sample-run.mjs';
import {
  REQUIRED_INPUTS,
  REQUIRED_PHASES,
  USAGE,
  UsageError,
  checkDifferential,
  main,
  validateArgs,
} from './parse-run.mjs';

const EXIT = { [STATUS.PASS]: 0, [STATUS.FAIL]: 1, [STATUS.UNPROVEN]: 2, [STATUS.BLOCK]: 3, usage: 4 };

/** Keep the driver's own reporting out of the TAP stream. */
function quiet(fn) {
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
    console.error = err;
  }
}

/** A run directory whose log is pinned to a real file on disk. */
function makeRun(mutate = (e) => e, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'b66-'));
  const script = join(dir, 'native-ui-b66-busy.ps1');
  writeFileSync(script, '# frozen harness under review\n');
  const sha = createHash('sha256').update(readFileSync(script)).digest('hex');
  const events = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, script_sha256: sha } : e)).map(mutate);
  const eventsPath = join(dir, 'events.jsonl');
  writeFileSync(eventsPath, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return {
    dir,
    script,
    sha,
    eventsPath,
    argv: [
      '--events', eventsPath,
      '--script', script,
      '--arm', over.arm ?? 'head',
      '--base', over.base ?? BASE,
      '--product-head', over.head ?? HEAD,
      '--exe-sha256', over.exeSha256 ?? '0'.repeat(64),
      '--port', String(over.port ?? PORT),
      '--evidence-root', over.evidenceRoot ?? ROOT,
      ...(over.extra ?? []),
    ],
  };
}

const drive = (r) => quiet(() => main(r.argv));

test('a lone head run exits 2 (UNPROVEN) and writes a verdict file', () => {
  const r = makeRun(undefined, { extra: ['--out', join(mkdtempSync(join(tmpdir(), 'b66-out-')), 'verdict.json')] });
  const out = r.argv[r.argv.length - 1];
  assert.equal(drive(r), EXIT[STATUS.UNPROVEN]);
  const v = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(v.overall, STATUS.UNPROVEN);
  assert.equal(v.arm, 'head');
  assert.equal(v.script_sha256_recomputed, r.sha);
  assert.equal(v.differential.observed, false);
  assert.match(v.differential.reason, /was not run/);
  assert.deepEqual(v.rows.map((x) => [x.id, x.status]), [
    ['R-B66-1', STATUS.UNPROVEN],
    ['R-B66-2', STATUS.UNPROVEN],
    ['R-B66-3', STATUS.PASS],
  ]);
});

test('a log pinned to a different script than the one on disk is blocked', () => {
  const r = makeRun((e) => (e.ev === 'run_start' ? { ...e, script_sha256: 'b'.repeat(64) } : e));
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('running the base while claiming the head arm is blocked', () => {
  const r = makeRun((e) => (e.ev === 'run_start' ? { ...e, head: BASE } : e));
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('driving another worker\'s port is blocked', () => {
  const r = makeRun((e) => (e.ev === 'run_start' ? { ...e, cdp_port: 9359 } : e));
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('overrunning the practical deadline is blocked', () => {
  const r = makeRun((e) => (e.ev === 'run_end' ? { ...e, elapsed_ms: 5_000_000 } : e));
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('completing the Open dialog instead of cancelling is blocked', () => {
  const r = makeRun((e) => e, {});
  const events = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, script_sha256: r.sha } : e));
  events.push({ ev: 'action', ms: 15100, kind: 'dialog_complete', target: 'Open', ok: true });
  writeFileSync(r.eventsPath, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('a jump seen only after the dialog closed exits 2 (UNPROVEN), not 0', () => {
  const r = makeRun((e) => (e.ev === 'nav' ? { ...e, ms: 15600, dialog_present: false } : e));
  assert.equal(drive(r), EXIT[STATUS.UNPROVEN]);
});

test('a control re-enabling mid-window exits 1 (FAIL)', () => {
  const r = makeRun((e) =>
    e.ev === 'controls' && e.ms === 14600 ? { ...e, items: { ...e.items, Save: false } } : e,
  );
  assert.equal(drive(r), EXIT[STATUS.FAIL]);
});

test('a truncated event log exits 3 rather than being quietly shortened', () => {
  const r = makeRun();
  const lines = readFileSync(r.eventsPath, 'utf8').split('\n');
  lines[12] = '{"ev":"controls","ms":135';
  writeFileSync(r.eventsPath, lines.join('\n'));
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('missing and malformed arguments exit 4', () => {
  const r = makeRun();
  assert.equal(quiet(() => main(r.argv.slice(0, 6))), EXIT.usage);
  assert.equal(quiet(() => main([...r.argv, '--nonsense', 'x'])), EXIT.usage);
  const badPort = r.argv.map((a, i) => (r.argv[i - 1] === '--port' ? '70000' : a));
  assert.equal(quiet(() => main(badPort)), EXIT.usage);
});

test('a log of only blank lines is blocked, not read as an empty but valid run', () => {
  const r = makeRun();
  writeFileSync(r.eventsPath, '\n\n\n');
  assert.equal(drive(r), EXIT[STATUS.BLOCK]);
});

test('a missing events file is a usage error, not a verdict', () => {
  const r = makeRun();
  const argv = r.argv.map((a, i) => (r.argv[i - 1] === '--events' ? join(r.dir, 'absent.jsonl') : a));
  assert.equal(quiet(() => main(argv)), EXIT.usage);
});

test('validateArgs names every problem it finds', () => {
  assert.deepEqual(validateArgs({}), [
    'missing --events',
    'missing --script',
    'missing --arm',
    'missing --base',
    'missing --port',
    'missing --evidence-root',
    'missing --exe-sha256',
    '--arm must be head or base, got undefined',
    '--base must be a full 40-hex sha',
    '--exe-sha256 must be a full 64-hex sha',
    '--port must be an integer 1-65535, got undefined',
  ]);
  const p = validateArgs({ events: 'e', script: 's', arm: 'head', base: 'f95', port: 1, evidenceRoot: 'r', exeSha256: '0'.repeat(64) });
  assert.ok(p.some((x) => /--product-head must be a full 40-hex/.test(x)), p.join('; '));
  assert.ok(p.some((x) => /--base must be a full 40-hex/.test(x)), p.join('; '));
  // The base arm pins head to base, so --product-head is not required there.
  assert.deepEqual(
    validateArgs({ events: 'e', script: 's', arm: 'base', base: BASE, port: PORT, evidenceRoot: ROOT, exeSha256: '0'.repeat(64) }),
    [],
  );
});

test('UsageError carries the message and USAGE is printable', () => {
  assert.ok(new UsageError('x') instanceof Error);
  assert.match(USAGE, /--evidence-root DIR/);
});

// --- the differential ------------------------------------------------------

test('the differential is only observed from a decidable verdict of the OTHER arm', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b66-diff-'));
  const write = (name, evs) => {
    const p = join(dir, name);
    writeFileSync(p, evs.map(e => JSON.stringify(e)).join('\n'));
    return p;
  };
  const expArgs = expectations({ exeSha256: '0000000000000000000000000000000000000000000000000000000000000000' });
  const modRs = (arm) => goodRun().map(e => e.ev === 'run_start' ? { ...e, arm } : e);
  const blockRs = () => goodRun().map(e => e.ev === 'run_start' ? { ...e, arm: 'base', script_sha256: 'a' } : e);

  assert.equal(checkDifferential(undefined, 'head', expArgs).observed, false);
  assert.match(checkDifferential(undefined, 'head', expArgs).reason, /was not run/);
  assert.equal(checkDifferential(join(dir, 'absent.jsonl'), 'head', expArgs).observed, false);
  assert.equal(checkDifferential(write('same.jsonl', modRs('head')), 'head', expArgs).observed, false);
  assert.match(checkDifferential(write('same2.jsonl', modRs('head')), 'head', expArgs).reason, /same arm/);
  assert.equal(checkDifferential(write('blocked.jsonl', blockRs()), 'head', expArgs).observed, false);
  // Remove the 'noverdict' case since parseEvents will always yield a decide structure now.

  const baseEvents = goodRun().map(e => e.ev === 'run_start' ? { ...e, arm: 'base', head: BASE, product_head: BASE } : e).map(e => e.ev === 'controls' && e.dialog_present ? { ...e, items: disabledAll(false) } : e); // items: disabledAll(false) triggers FAIL for R-B66-1/2
  const ok = checkDifferential(write('base.jsonl', baseEvents), 'head', expArgs);
  assert.equal(ok.observed, true);
  assert.match(ok.reason, /base arm differential conditions met/);
});

test('with the base arm supplied, the head PASS no longer carries the lone-arm caveat', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b66-both-'));
  const baseLog = join(dir, 'base-events.jsonl');
  const out = join(dir, 'head-verdict.json');
  const r = makeRun(undefined, { extra: ['--differential-file', baseLog, '--out', out] });
  const baseEvents = goodRun().map(e => e.ev === 'run_start' ? { ...e, arm: 'base', head: BASE, product_head: BASE, script_sha256: r.sha } : e).map(e => e.ev === 'controls' && e.dialog_present ? { ...e, items: disabledAll(false) } : e);
  writeFileSync(baseLog, baseEvents.map(e => JSON.stringify(e)).join('\n'));
  assert.equal(drive(r), EXIT[STATUS.PASS]);
  const v = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(v.differential.observed, true);
  assert.equal(v.notes.filter((n) => /base arm/.test(n)).length, 0);
});

// --- schema drift between the harness and the parser ------------------------
// The parser blocks a run when a required gate or timing phase is missing. If
// the harness ever renames one, every real run would BLOCK for a reason nobody
// can see without a lease, so the two files are checked against each other here.

const HARNESS = new URL('../native-ui-b66-busy.ps1', import.meta.url);

function emittedNames(pattern) {
  const ps = readFileSync(HARNESS, 'utf8');
  return new Set([...ps.matchAll(pattern)].map((m) => m[1]));
}

test('the harness emits every gate name the parser requires', () => {
  const gates = emittedNames(/Gate\s+'([^']+)'/g);
  assert.ok(gates.size > 0, 'no Gate calls found; the harness pattern changed');
  for (const name of REQUIRED_INPUTS) {
    assert.ok(gates.has(name), `harness never emits gate "${name}"; a real run would BLOCK`);
  }
});

test('the harness reports every timing phase the parser requires', () => {
  const phases = emittedNames(/Timing\s+'([^']+)'/g);
  assert.ok(phases.size > 0, 'no Timing calls found; the harness pattern changed');
  for (const phase of REQUIRED_PHASES) {
    assert.ok(phases.has(phase), `harness never reports timing phase "${phase}"; a real run would BLOCK`);
  }
});

test('the harness writes the event discriminators the parser reads', () => {
  const ps = readFileSync(HARNESS, 'utf8');
  for (const ev of ['run_start', 'gate', 'timing', 'dialog', 'nav', 'plan_applied', 'controls',
    'timeline_mark', 'action', 'baseline', 'final', 'cleanup', 'run_end', 'error', 'app']) {
    assert.match(ps, new RegExp(`ev = '${ev}'`), `harness never emits an "${ev}" event`);
  }
});

test('the harness cancels the measured dialog and never completes it', () => {
  const ps = readFileSync(HARNESS, 'utf8');
  assert.match(ps, /phase = 'setup'/);
  assert.match(ps, /phase = 'window'/);
  assert.match(ps, /kind = 'dialog_cancel'/);
  // dialog_complete may only ever be attributed to the setup fixture load; if it
  // ever appears in the window phase the overlap was destroyed by cancel_all.
  const completes = [...ps.matchAll(/phase = '(\w+)'; kind = 'dialog_complete'/g)].map((m) => m[1]);
  assert.deepEqual(completes, ['setup'], 'the measured dialog must never be completed');
});
