// Offline suite for scripts/b66/verdict.mjs. Run with:
//   node --test scripts/b66/verdict.test.mjs
// No app, no GUI, no build, no network, no dependencies beyond node:test.
//
// The point of these tests is not "the parser returns what it returns": it is
// that a run which observed nothing, observed it on the wrong commit, overran
// its deadline, or touched another worker's lease can never be reported as
// PASS. Every negative case below is a way a harness could otherwise lie.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROWS,
  STATUS,
  decide,
  findDuplicateActivations,
  findP0Prime,
  formatVerdict,
  parseEvents,
} from './verdict.mjs';
import { BASE, disabledAll, expectations as exp, goodRun } from './sample-run.mjs';

const run = (events, e = {}) => decide({ events, errors: [] }, exp({ differentialObserved: true, ...e }));
const row = (v, id) => v.rows.find((r) => r.id === id);

test('a run that really observed the overlap passes all three rows', () => {
  const v = run(goodRun());
  assert.equal(v.overall, STATUS.PASS);
  for (const id of ROWS) assert.equal(row(v, id).status, STATUS.PASS, `${id}: ${row(v, id).reasons.join('; ')}`);
  assert.equal(v.p0prime.holds, true);
  assert.equal(v.p0prime.t_dialog_open, 10000);
  assert.equal(v.p0prime.t_refresh_done, 12000);
  assert.equal(v.p0prime.t_busy_clear, 15200);
  for (const g of ['pins', 'ownership', 'deadlines', 'inputs']) assert.equal(v.gates[g].ok, true, g);
});

test('a single arm cannot claim the PR #66 differential', () => {
  const v = run(goodRun(), { differentialObserved: false });
  assert.match(v.rows.find((r) => r.id === 'R-B66-1').reasons.join('\n'), /downgraded to UNPROVEN/);
  const both = run(goodRun(), { differentialObserved: true });
  assert.equal(both.overall, STATUS.PASS);
});

// --- false-pass resistance: the oracle -------------------------------------

test("jump seen only after the dialog closed is UNPROVEN, never PASS (P0')", () => {
  const ev = goodRun().map((e) =>
    e.ev === 'nav' ? { ...e, ms: 15600, dialog_present: false } : e,
  );
  const v = run(ev);
  assert.equal(row(v, 'R-B66-1').status, STATUS.UNPROVEN);
  assert.equal(row(v, 'R-B66-2').status, STATUS.UNPROVEN);
  assert.equal(v.overall, STATUS.UNPROVEN);
  assert.match(row(v, 'R-B66-1').reasons.join('\n'), /queued behind the modal/);
  // R-B66-3 needs no overlap, so it is still decidable on its own.
  assert.equal(row(v, 'R-B66-3').status, STATUS.PASS);
});

test('no jump at all is UNPROVEN with an explicit reason', () => {
  const v = run(goodRun().filter((e) => e.ev !== 'nav'));
  assert.equal(row(v, 'R-B66-1').status, STATUS.UNPROVEN);
  assert.match(row(v, 'R-B66-1').reasons.join('\n'), /no One Tap -> Studio jump/);
});

test('a jump before the dialog opened proves nothing', () => {
  const ev = goodRun().map((e) => (e.ev === 'nav' ? { ...e, ms: 9000 } : e));
  assert.equal(findP0Prime(ev).holds, false);
  assert.equal(row(run(ev), 'R-B66-1').status, STATUS.UNPROVEN);
});

// --- false-pass resistance: the control reads ------------------------------

test('a read missing one control fails instead of passing on the rest', () => {
  const ev = goodRun().map((e) => {
    if (e.ev !== 'controls' || e.ms !== 13500) return e;
    const items = { ...e.items };
    delete items['Save As'];
    return { ...e, items };
  });
  const r1 = row(run(ev), 'R-B66-1');
  assert.equal(r1.status, STATUS.FAIL);
  assert.match(r1.reasons.join('\n'), /missing control "Save As"/);
});

test('a stringy or undefined disabled value is not a disabled control', () => {
  for (const bad of ['true', 1, null, undefined]) {
    const ev = goodRun().map((e) =>
      e.ev === 'controls' && e.ms === 14600 ? { ...e, items: { ...e.items, Close: bad } } : e,
    );
    const r1 = row(run(ev), 'R-B66-1');
    assert.equal(r1.status, STATUS.FAIL, `value ${JSON.stringify(bad)} must not pass`);
    assert.match(r1.reasons.join('\n'), /"Close" was NOT disabled/);
  }
});

test('one control re-enabling mid-window is the base behaviour and must fail', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'controls' && e.ms === 14600 ? { ...e, items: { ...e.items, Save: false, Close: false } } : e,
  );
  const r1 = row(run(ev), 'R-B66-1');
  assert.equal(r1.status, STATUS.FAIL);
  assert.match(r1.reasons.join('\n'), /"Save" was NOT disabled at 14600ms/);
});

test('too few reads, or reads that do not span the window, cannot pass', () => {
  const few = goodRun().filter((e) => !(e.ev === 'controls' && e.ms === 12500));
  assert.match(row(run(few), 'R-B66-1').reasons.join('\n'), /at least 3 are required/);
  const tight = goodRun().map((e) => (e.ev === 'controls' && e.ms === 14600 ? { ...e, ms: 13000 } : e));
  assert.match(row(run(tight), 'R-B66-1').reasons.join('\n'), /span 500ms/);
});

test('a read that does not confirm the dialog was still open cannot pass', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'controls' && e.ms === 13500 ? { ...e, dialog_present: false } : e,
  );
  assert.match(row(run(ev), 'R-B66-1').reasons.join('\n'), /did not confirm the dialog was still open/);
});

// --- false-pass resistance: the edit gate ----------------------------------

test('a split that went through during the window fails R-B66-2', () => {
  const ev = goodRun().map((e) => (e.ev === 'timeline_mark' && e.ms === 14700 ? { ...e, clips: 2 } : e));
  const r2 = row(run(ev), 'R-B66-2');
  assert.equal(r2.status, STATUS.FAIL);
  assert.match(r2.reasons.join('\n'), /clip count changed/);
});

test('a playhead that moved under ,/. fails R-B66-2', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'timeline_mark' && e.ms === 14700 ? { ...e, playhead_left: '360px' } : e,
  );
  assert.match(row(run(ev), 'R-B66-2').reasons.join('\n'), /playhead position changed/);
});

test('dispatching no keys proves no refusal', () => {
  const ev = goodRun().filter((e) => e.kind !== 'keydown');
  assert.match(row(run(ev), 'R-B66-2').reasons.join('\n'), /no "\." edit key/);
});

// --- false-pass resistance: the aftermath ----------------------------------

test('a second revision bump means something was edited during the window', () => {
  const ev = goodRun().map((e) => (e.ev === 'final' ? { ...e, rev: 6 } : e));
  const r3 = row(run(ev), 'R-B66-3');
  assert.equal(r3.status, STATUS.FAIL);
  assert.match(r3.reasons.join('\n'), /advanced by 2, expected exactly 1/);
});

test('a second project.json write fails R-B66-3', () => {
  const ev = goodRun().map((e) => (e.ev === 'final' ? { ...e, project_writes: 2 } : e));
  assert.match(row(run(ev), 'R-B66-3').reasons.join('\n'), /changed 2 time/);
});

test('a status line stuck on Working after cancel is a wedged counter', () => {
  const ev = goodRun().map((e) => (e.ev === 'final' ? { ...e, status_text: 'Working…' } : e));
  const r3 = row(run(ev), 'R-B66-3');
  assert.equal(r3.status, STATUS.FAIL);
  assert.match(r3.reasons.join('\n'), /still shows Working/);
});

test('controls still disabled after cancel means busy never cleared', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'controls' && e.ms === 15600 ? { ...e, items: disabledAll(true) } : e,
  );
  const r3 = row(run(ev), 'R-B66-3');
  assert.equal(r3.status, STATUS.FAIL);
  assert.match(r3.reasons.join('\n'), /still disabled after cancel/);
});

test('switching project during the window invalidates the aftermath', () => {
  const ev = goodRun().map((e) => (e.ev === 'final' ? { ...e, same_project: false } : e));
  assert.match(row(run(ev), 'R-B66-3').reasons.join('\n'), /not the one the window started with/);
});

// --- false-pass resistance: scenario integrity -----------------------------

test('completing the Open dialog blocks every row (cancel_all destroyed the overlap)', () => {
  const ev = [...goodRun(), { ev: 'action', ms: 15100, kind: 'dialog_complete', target: 'Open', ok: true }];
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  for (const id of ROWS) assert.equal(row(v, id).status, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /cancel_all/);
});

test('completing the MEASURED dialog blocks even when labelled as the window phase', () => {
  const ev = [...goodRun(), { ev: 'action', ms: 15100, phase: 'window', kind: 'dialog_complete', target: 'Open', ok: true }];
  assert.equal(run(ev).overall, STATUS.BLOCK);
});

test('completing the fixture dialog during setup is legitimate and does not block', () => {
  const v = run(goodRun());
  assert.equal(v.overall, STATUS.PASS, v.blocking.join('; '));
  assert.equal(v.blocking.filter((b) => /cancel_all/.test(b)).length, 0);
});

test('the setup dialog is never mistaken for the measured window', () => {
  // Without phase scoping this log looks like a perfect P0': a dialog was open
  // at 3500-4500 and a Studio jump landed inside it at 4000.
  const ev = goodRun()
    .filter((e) => !(e.ev === 'dialog' && e.phase === 'window'))
    .map((e) => (e.ev === 'nav' ? { ...e, ms: 4000, dialog_present: true } : e));
  const p0 = findP0Prime(ev);
  assert.equal(p0.holds, false);
  assert.match(p0.reason, /measured window's dialog was never observed open/);
  assert.equal(row(run(ev), 'R-B66-1').status, STATUS.UNPROVEN);
});

test('a dialog event with no phase cannot establish the window', () => {
  const ev = goodRun().map((e) => (e.ev === 'dialog' ? { ...e, phase: undefined } : e));
  assert.equal(findP0Prime(ev).holds, false);
  const v = run(ev);
  // Fail closed: with no window there is no overlap to prove and no release to
  // observe, so nothing may be claimed. It must never come out as PASS.
  assert.notEqual(v.overall, STATUS.PASS);
  assert.equal(row(v, 'R-B66-1').status, STATUS.UNPROVEN);
  assert.equal(row(v, 'R-B66-3').status, STATUS.FAIL);
  assert.match(row(v, 'R-B66-3').reasons.join('\n'), /no control read after the dialog closed/);
});

test('a cancel attributed to setup does not release the measured window', () => {
  const ev = goodRun().map((e) => (e.kind === 'dialog_cancel' ? { ...e, phase: 'setup' } : e));
  assert.match(run(ev).blocking.join('\n'), /never confirmed cancelled/);
});

test('without a plan_applied observation the aftermath has nothing to compare to', () => {
  const ev = goodRun().filter((e) => e.ev !== 'plan_applied');
  const r3 = row(run(ev), 'R-B66-3');
  assert.equal(r3.status, STATUS.FAIL);
  assert.match(r3.reasons.join('\n'), /no plan_applied observation/);
});

test('clips lost between the applied plan and the cancel fail R-B66-3', () => {
  const ev = goodRun().map((e) => (e.ev === 'final' ? { ...e, clips: 0 } : e));
  assert.match(row(run(ev), 'R-B66-3').reasons.join('\n'), /expected the applied plan's 1/);
});

test('a non-empty starting timeline means start_one_tap never ran', () => {
  const ev = goodRun().map((e) => (e.ev === 'baseline' ? { ...e, clips: 2 } : e));
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /timeline was not empty/);
});

test('no confirmed cancel means busy was never released through the supported path', () => {
  const ev = goodRun().map((e) => (e.kind === 'dialog_cancel' ? { ...e, ok: false } : e));
  assert.equal(run(ev).overall, STATUS.BLOCK);
});

test('an unexpected app exit blocks the run rather than reporting UI failures', () => {
  const ev = [...goodRun(), { ev: 'app', ms: 14000, state: 'exited', exit_code: 3 }];
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /application exited/);
});

test('an expected exit is not an error', () => {
  const ev = [...goodRun(), { ev: 'app', ms: 16800, state: 'exited', exit_code: 0, expected: true }];
  assert.equal(run(ev).overall, STATUS.PASS);
});

test('non-terminating PowerShell errors block even with zero assertion failures', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_end' ? { ...e, failures: 0, ps_error_records: 3 } : e));
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /non-terminating PowerShell error/);
});

test('a run_end that omits the error-record count is not trusted', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'run_end' ? { ev: 'run_end', ms: e.ms, elapsed_ms: e.elapsed_ms, failures: 0 } : e,
  );
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /non-terminating PowerShell error/);
});

test('re-invoking a control after a possible click is unattributable and blocks', () => {
  const ev = [...goodRun(), { ev: 'action', ms: 8500, kind: 'uia_invoke', target: 'Generate', ok: true }];
  assert.deepEqual(findDuplicateActivations(ev), ['uia_invoke:Generate']);
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /activated more than once/);
});

test('a harness error attributed to a row fails that row only', () => {
  const ev = [...goodRun(), { ev: 'error', ms: 14000, row: 'R-B66-2', stage: 'keydown', message: 'eval threw' }];
  const v = run(ev);
  assert.equal(row(v, 'R-B66-2').status, STATUS.FAIL);
  assert.equal(row(v, 'R-B66-1').status, STATUS.PASS);
});

test('an unattributed harness error blocks everything', () => {
  const ev = [...goodRun(), { ev: 'error', ms: 14000, stage: 'cdp', message: 'socket closed' }];
  assert.equal(run(ev).overall, STATUS.BLOCK);
});

// --- pin gate --------------------------------------------------------------

test('a short SHA cannot be compared against the reviewed diff', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, head: '57b9f9d' } : e));
  const v = run(ev);
  assert.equal(v.gates.pins.ok, false);
  assert.match(v.gates.pins.reasons.join('\n'), /not a full 40-hex sha/);
  assert.equal(v.overall, STATUS.BLOCK);
});

test('running the base while claiming the head arm is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, head: BASE } : e));
  const v = run(ev);
  assert.match(v.gates.pins.reasons.join('\n'), /!= expected/);
  assert.equal(v.overall, STATUS.BLOCK);
});

test('the base arm pins against the base sha', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'run_start' ? { ...e, arm: 'base', head: BASE, product_head: BASE } : e,
  );
  const v = run(ev, { arm: 'base', productHead: BASE });
  assert.equal(v.gates.pins.ok, true, v.gates.pins.reasons.join('; '));
  assert.equal(v.arm, 'base');
});

test('a dirty reviewed tree is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, dirty: 2 } : e));
  assert.match(run(ev).gates.pins.reasons.join('\n'), /not clean/);
});

test('a harness script that is not the reviewed one is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, script_sha256: 'b'.repeat(64) } : e));
  const v = run(ev);
  assert.match(v.gates.pins.reasons.join('\n'), /script_sha256/);
  assert.equal(v.overall, STATUS.BLOCK);
});

test('a truncated script digest is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, script_sha256: 'abcd' } : e));
  assert.match(run(ev).gates.pins.reasons.join('\n'), /not a full 64-hex digest/);
});

test('building inside the harness instead of using a prebuilt exe is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, exe_kind: 'built' } : e));
  assert.match(run(ev).gates.pins.reasons.join('\n'), /must be "supplied"/);
});

// --- ownership gate --------------------------------------------------------

test('driving another worker\'s CDP port is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_start' ? { ...e, cdp_port: 9359 } : e));
  const v = run(ev);
  assert.equal(v.gates.ownership.ok, false);
  assert.match(v.gates.ownership.reasons.join('\n'), /cdp_port/);
});

test('writing evidence outside the owned root is rejected', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'run_start' ? { ...e, run_root: 'C:/dev/aerodirector-reviews/native-ui-smoke/run-9' } : e,
  );
  assert.match(run(ev).gates.ownership.reasons.join('\n'), /not inside the owned evidence root/);
});

test('a sibling run directory inside the owned root is accepted', () => {
  const v = run(goodRun());
  assert.equal(v.gates.ownership.ok, true, v.gates.ownership.reasons.join('; '));
});

test('killing a process that does not carry this run\'s port marker is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'cleanup' ? { ...e, killed_other: 1 } : e));
  const v = run(ev);
  assert.equal(v.gates.ownership.ok, false);
  assert.match(v.gates.ownership.reasons.join('\n'), /not carrying this run's port marker/);
});

test('touching a foreign path during cleanup is rejected', () => {
  const ev = goodRun().map((e) => (e.ev === 'cleanup' ? { ...e, touched_foreign: true } : e));
  assert.match(run(ev).gates.ownership.reasons.join('\n'), /outside its own run directory/);
});

test('never recording cleanup means ownership was never released', () => {
  const ev = goodRun().filter((e) => e.ev !== 'cleanup');
  assert.match(run(ev).gates.ownership.reasons.join('\n'), /no cleanup event/);
});

// --- deadline gate ---------------------------------------------------------

test('overrunning the practical deadline blocks the run', () => {
  const ev = goodRun().map((e) => (e.ev === 'run_end' ? { ...e, elapsed_ms: 1_200_000 } : e));
  const v = run(ev);
  assert.equal(v.gates.deadlines.ok, false);
  assert.match(v.gates.deadlines.reasons.join('\n'), /exceeded the practical deadline/);
  assert.equal(v.overall, STATUS.BLOCK);
});

test('a blown bounded phase blocks the run', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'timing' && e.phase === 'window_poll' ? { ...e, elapsed_ms: 90000, exceeded: true } : e,
  );
  assert.match(run(ev).gates.deadlines.reasons.join('\n'), /window_poll.*exceeded its budget/);
});

test('a phase that never reported is treated as blown, not as fine', () => {
  const ev = goodRun().filter((e) => !(e.ev === 'timing' && e.phase === 'dialog_cancel'));
  assert.match(run(ev).gates.deadlines.reasons.join('\n'), /never reported a bounded timing/);
});

test('a run that never reached its terminus is blocked', () => {
  const ev = goodRun().filter((e) => e.ev !== 'run_end');
  assert.match(run(ev).gates.deadlines.reasons.join('\n'), /no run_end event/);
});

test('a timing without numbers is not a bounded phase', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'timing' && e.phase === 'cdp_connect' ? { ev: 'timing', ms: 200, phase: 'cdp_connect' } : e,
  );
  assert.match(run(ev).gates.deadlines.reasons.join('\n'), /without numeric elapsed\/budget/);
});

// --- preflight input gate --------------------------------------------------

test('an input that was never validated before launch blocks the run', () => {
  const ev = goodRun().filter((e) => !(e.ev === 'gate' && e.name === 'fixture_cache'));
  const v = run(ev);
  assert.equal(v.gates.inputs.ok, false);
  assert.match(v.gates.inputs.reasons.join('\n'), /never validated/);
  assert.equal(v.overall, STATUS.BLOCK);
});

test('a failed preflight gate blocks the run', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'gate' && e.name === 'fixture_cache' ? { ...e, ok: false, detail: 'rate 30000/1001 has no 3s candidate' } : e,
  );
  const v = run(ev);
  assert.match(v.gates.inputs.reasons.join('\n'), /no 3s candidate/);
  assert.equal(v.overall, STATUS.BLOCK);
});

// --- log integrity ---------------------------------------------------------

test('a truncated or malformed log blocks instead of being quietly shortened', () => {
  const lines = goodRun().map((e) => JSON.stringify(e));
  lines[12] = '{"ev":"controls","ms":135';
  const log = parseEvents(lines);
  assert.equal(log.errors.length, 1);
  assert.match(log.errors[0], /not JSON/);
  assert.equal(decide(log, exp()).overall, STATUS.BLOCK);
});

test('events without a discriminator or a clock are rejected', () => {
  const log = parseEvents([JSON.stringify({ ms: 1 }), JSON.stringify({ ev: 'x' }), '[1,2]']);
  assert.equal(log.errors.length, 3);
  assert.match(log.errors.join('\n'), /missing "ev" discriminator/);
  assert.match(log.errors.join('\n'), /missing monotonic "ms"/);
  assert.match(log.errors.join('\n'), /not an object/);
});

test('an empty log blocks every row', () => {
  const v = decide({ events: [], errors: [] }, exp());
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.blocking.join('\n'), /no usable events/);
  for (const id of ROWS) assert.equal(row(v, id).status, STATUS.BLOCK);
});

test('a log with no run_start cannot be pinned to a commit', () => {
  const v = run(goodRun().filter((e) => e.ev !== 'run_start'));
  assert.equal(v.gates.pins.ok, false);
  assert.match(v.gates.pins.reasons.join('\n'), /no run_start/);
});

// --- reporting -------------------------------------------------------------

test('formatVerdict reports gates, rows, P0 prime and blocking reasons', () => {
  const text = formatVerdict(run(goodRun()));
  assert.match(text, /overall: PASS/);
  assert.match(text, /arm: head/);
  assert.match(text, /P0': holds/);
  for (const id of ROWS) assert.match(text, new RegExp(`${id}: PASS`));
  for (const g of ['pins', 'ownership', 'deadlines', 'inputs']) assert.match(text, new RegExp(`gate ${g}: ok`));
});

test('formatVerdict surfaces an UNPROVEN oracle as a finding, not a failure', () => {
  const ev = goodRun().map((e) => (e.ev === 'nav' ? { ...e, ms: 15600, dialog_present: false } : e));
  const text = formatVerdict(run(ev));
  assert.match(text, /R-B66-1: UNPROVEN/);
  assert.match(text, /R-B66-3: PASS/);
  assert.match(text, /overall: UNPROVEN/);
  assert.doesNotMatch(text, /overall: FAIL/);
});

// --- B1 false-pass regressions ---
test('first window probe showing Studio makes P0 prime indeterminate', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'probe' && e.phase === 'window' && !e.studio
      ? { ...e, studio: true, onetap: false }
      : e
  );
  const v = run(ev);
  assert.equal(v.p0prime.holds, false);
  assert.match(v.p0prime.reason, /indeterminate/);
});

test('no witness probe before jump means P0 prime fails', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'probe' && e.phase === 'window'
      ? { ...e, dialog_present: false }
      : e
  );
  const v = run(ev);
  assert.equal(v.p0prime.holds, false);
  assert.match(v.p0prime.reason, /no witness probe/);
});

// --- B6 false-pass regressions ---
test('dispatching only s proves no refusal', () => {
  const ev = goodRun().map((e) =>
    e.kind === 'keydown' && e.target === '.' ? { ...e, target: 's' } : e
  );
  const v = run(ev);
  assert.equal(row(v, 'R-B66-2').status, STATUS.FAIL);
  assert.match(row(v, 'R-B66-2').reasons.join('\n'), /no "\." edit key was dispatched/);
});

// --- B7 false-pass regressions ---
test('run_end failures > 0 blocks the run', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'run_end' ? { ...e, failures: 3 } : e
  );
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.gates.inputs.reasons.join('\n'), /run_end reported 3 failures/);
});

test('gate with ok false blocks the run', () => {
  const ev = goodRun().map((e) =>
    e.ev === 'gate' && e.name === 'fixture_cache' ? { ...e, ok: false } : e
  );
  const v = run(ev);
  assert.equal(v.overall, STATUS.BLOCK);
  assert.match(v.gates.inputs.reasons.join('\n'), /gate "fixture_cache" failed/);
});
