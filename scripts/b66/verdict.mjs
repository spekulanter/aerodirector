// Offline verdict parser for the PR #66 native busy-overlap harness
// (scripts/native-ui-b66-busy.ps1). It never touches the app, the GUI or the
// network: it reads the harness's JSONL event log and decides R-B66-1/2/3.
//
// The whole reason this file exists is that a harness which observed nothing
// must not be able to say PASS. Every rule below is therefore written to fail
// closed: a missing field, an absent control, a truncated line, a pin mismatch,
// a repeated click or a blown deadline downgrades the row, never upgrades it.
// The completion oracle (One Tap -> Studio auto-nav while the native dialog is
// still up) is the only thing that proves a refresh settled inside the Open
// scope; without it R-B66-1/2 are UNPROVEN, which is a finding, not a pass.

/** Row identifiers this parser decides. */
export const ROWS = ['R-B66-1', 'R-B66-2', 'R-B66-3'];

/** Statuses, ordered from most to least conclusive. */
export const STATUS = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  UNPROVEN: 'UNPROVEN',
  BLOCK: 'BLOCK',
};

/** Controls that must appear in every in-window read, with their expected state. */
export const TOKENLESS_CONTROLS = ['New', 'Open', 'Save', 'Save As', 'Close'];

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/**
 * Parse a JSONL event log. Unparseable or schema-less lines are reported rather
 * than skipped: a half-written log cannot prove anything, so the caller blocks.
 * @param {string[]} lines
 * @returns {{events: object[], errors: string[]}}
 */
export function parseEvents(lines) {
  const events = [];
  const errors = [];
  lines.forEach((raw, i) => {
    const line = String(raw).trim();
    if (!line) return;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      errors.push(`line ${i + 1}: not JSON`);
      return;
    }
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
      errors.push(`line ${i + 1}: not an object`);
      return;
    }
    if (typeof ev.ev !== 'string' || !ev.ev) {
      errors.push(`line ${i + 1}: missing "ev" discriminator`);
      return;
    }
    if (typeof ev.ms !== 'number' || !Number.isFinite(ev.ms)) {
      errors.push(`line ${i + 1} (${ev.ev}): missing monotonic "ms"`);
      return;
    }
    events.push(ev);
  });
  return { events, errors };
}

const byEv = (events, name) => events.filter((e) => e.ev === name);
const first = (events, name) => byEv(events, name)[0] ?? null;

/** Strictly-true test: undefined/null/'true' must never count as disabled. */
const isTrue = (v) => v === true;
const isFalse = (v) => v === false;

/**
 * Pin gate. The run must have executed the reviewed head, with the reviewed
 * harness script, on a clean tree, in the arm it claims. Full 40-hex SHAs only:
 * a short SHA cannot be compared against the reviewed diff.
 * @param {object[]} events
 * @param {object} exp pins supplied by the caller
 */
export function checkPins(events, exp) {
  const reasons = [];
  const rs = first(events, 'run_start');
  if (!rs) return { ok: false, reasons: ['no run_start event'] };
  const want40 = (label, actual, expected) => {
    if (typeof actual !== 'string' || !HEX40.test(actual)) {
      reasons.push(`${label} is not a full 40-hex sha: ${JSON.stringify(actual)}`);
      return;
    }
    if (actual !== expected) reasons.push(`${label} ${actual} != expected ${expected}`);
  };
  want40('head', rs.head, exp.productHead);
  want40('base', rs.base, exp.base);
  if (typeof rs.exe_sha256 !== 'string' || !HEX64.test(rs.exe_sha256)) {
    reasons.push(`exe_sha256 is not a full 64-hex digest: ${JSON.stringify(rs.exe_sha256)}`);
  } else if (rs.exe_sha256 !== exp.exeSha256) {
    reasons.push(`exe_sha256 ${rs.exe_sha256} != expected ${exp.exeSha256}`);
  }
  if (typeof rs.script_sha256 !== 'string' || !HEX64.test(rs.script_sha256)) {
    reasons.push(`script_sha256 is not a full 64-hex digest: ${JSON.stringify(rs.script_sha256)}`);
  } else if (rs.script_sha256 !== exp.scriptSha256) {
    reasons.push(`script_sha256 ${rs.script_sha256} != expected ${exp.scriptSha256}`);
  }
  if (rs.arm !== exp.arm) reasons.push(`arm ${JSON.stringify(rs.arm)} != expected ${JSON.stringify(exp.arm)}`);
  if (rs.dirty !== 0) reasons.push(`worktree not clean at run time: dirty=${JSON.stringify(rs.dirty)}`);
  if (rs.exe_kind !== 'supplied') {
    reasons.push(`exe_kind must be "supplied" (prebuilt -ExePath, no build in this harness): ${JSON.stringify(rs.exe_kind)}`);
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Ownership gate: this run may only ever have driven its own CDP port, its own
 * run directory and the processes carrying that port marker. Anything else means
 * it could have disturbed another worker's lease, so the run is rejected.
 * @param {object[]} events
 * @param {object} exp
 */
export function checkOwnership(events, exp) {
  const reasons = [];
  const rs = first(events, 'run_start');
  if (!rs) return { ok: false, reasons: ['no run_start event'] };
  if (rs.cdp_port !== exp.cdpPort) {
    reasons.push(`cdp_port ${JSON.stringify(rs.cdp_port)} != this run's port ${exp.cdpPort}`);
  }
  const root = typeof rs.run_root === 'string' ? rs.run_root.replace(/\\/g, '/') : '';
  const want = String(exp.evidenceRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  if (!root || !(root === want || root.startsWith(want + '/'))) {
    reasons.push(`run_root ${JSON.stringify(rs.run_root)} is not inside the owned evidence root ${want}`);
  }
  for (const c of byEv(events, 'cleanup')) {
    if (c.killed_other > 0) reasons.push(`cleanup killed ${c.killed_other} process(es) not carrying this run's port marker`);
    if (c.touched_foreign === true) reasons.push('cleanup touched a path outside its own run directory');
  }
  if (!first(events, 'cleanup')) reasons.push('no cleanup event: process/port ownership was never released or recorded');
  return { ok: reasons.length === 0, reasons };
}

/**
 * Deadline gate. Every bounded phase must have reported itself, and the whole
 * run must have stayed inside its practical budget. A phase that never reported
 * is treated as blown: silence is not success.
 * @param {object[]} events
 * @param {object} exp
 */
export function checkDeadlines(events, exp) {
  const reasons = [];
  const timings = byEv(events, 'timing');
  const seen = new Set(timings.map((t) => t.phase));
  for (const phase of exp.requiredPhases) {
    if (!seen.has(phase)) reasons.push(`phase "${phase}" never reported a bounded timing`);
  }
  for (const t of timings) {
    if (t.exceeded === true) {
      reasons.push(`phase "${t.phase}" exceeded its budget: ${t.elapsed_ms}ms > ${t.budget_ms}ms`);
    } else if (typeof t.budget_ms !== 'number' || typeof t.elapsed_ms !== 'number') {
      reasons.push(`phase "${t.phase}" reported a timing without numeric elapsed/budget`);
    }
  }
  const end = first(events, 'run_end');
  if (!end) reasons.push('no run_end event: the run did not reach its own terminus');
  else if (!(typeof end.elapsed_ms === 'number' && end.elapsed_ms <= exp.deadlineMs)) {
    reasons.push(`overall run ${end.elapsed_ms}ms exceeded the practical deadline ${exp.deadlineMs}ms`);
  }
  return { ok: reasons.length === 0, reasons, timings };
}

/**
 * Preflight input gate. The harness validates its inputs before launching; this
 * re-checks that it recorded a decision for every required input and that all
 * of them passed. An unrecorded input is a failed input.
 * @param {object[]} events
 * @param {object} exp
 */
export function checkInputs(events, exp) {
  const reasons = [];
  const gates = byEv(events, 'gate');
  const seen = new Map(gates.map((g) => [g.name, g]));
  for (const name of exp.requiredInputs) {
    const g = seen.get(name);
    if (!g) reasons.push(`input "${name}" was never validated before launch`);
  }
  for (const g of gates) {
    if (g.ok !== true) reasons.push(`gate "${g.name}" failed: ${g.detail ?? 'no detail'}`);
  }
  const end = first(events, 'run_end');
  if (end && end.failures !== 0) reasons.push(`run_end reported ${end.failures} failures`);
  return { ok: reasons.length === 0, reasons };
}

/**
 * The P0' precondition: the One Tap -> Studio jump was observed while the
 * native dialog was still on screen, after the dialog opened. This is the only
 * evidence that a refresh scope completed inside the Open scope.
 *
 * Only the measured window's dialog counts. The run necessarily opens and
 * completes an earlier dialog to load the fixture project, and mistaking that
 * one for the window would let a run with no overlap at all look like P0'.
 * @param {object[]} events
 */
export function findP0Prime(events) {
  const win = byEv(events, 'dialog').filter((d) => d.phase === 'window');
  const open = win.find((d) => d.state === 'open');
  const gone = win.find((d) => d.state === 'gone');
  const jumps = byEv(events, 'nav').filter((n) => n.to === 'Studio');
  if (!open) {
    return { holds: false, reason: "the measured window's dialog was never observed open", open: null, gone, jumps };
  }
  
  const probes = byEv(events, 'probe').filter((p) => p.phase === 'window');
  const actionOpen = byEv(events, 'action').find((a) => a.kind === 'dom_click' && a.target === 'Open');
  const tOpen = actionOpen ? actionOpen.ms : open.ms;

  const witness = probes.find(p => p.dialog_present === true && p.onetap === true && p.inflight === true && !p.studio && p.ms >= tOpen);
  if (probes.some(p => p.studio && p.ms < jumps[0]?.ms && (!witness || p.ms < witness.ms))) {
    return { holds: false, reason: "indeterminate: first window probe already showed Studio", open, gone, jumps, indeterminate: true };
  }

  const during = jumps.filter((n) => n.dialog_present === true && n.ms >= open.ms && (!gone || n.ms <= gone.ms));
  
  if (during.length > 0) {
    if (!witness || witness.ms >= during[0].ms) {
       return { holds: false, reason: "no witness probe observed before the jump", open, gone, jumps };
    }
    return { holds: true, open, gone, jumps, nav: during[0], witness };
  }
  
  const after = jumps.filter((n) => gone && n.ms > gone.ms);
  if (after.length > 0) {
    return {
      holds: false,
      reason: 'native event delivery queued behind the modal dialog: the jump was only observed after it closed',
      open,
      gone,
      jumps,
      nav: after[0],
    };
  }
  return { holds: false, reason: 'no One Tap -> Studio jump was observed at all', open, gone, jumps };
}

/**
 * Did the harness complete the MEASURED window's dialog? Completing it runs
 * project_open, which calls jobs.cancel_all(), so the overlap is destroyed and
 * no row can be claimed. The fixture load also completes a dialog, which is why
 * the setup phase is excluded rather than the kind being enough.
 */
function dialogWasCompleted(events) {
  return byEv(events, 'action').some((a) => a.kind === 'dialog_complete' && a.phase !== 'setup');
}

/**
 * A control may only be invoked once. Retrying a UIA invoke after a click may
 * already have landed risks a second, unattributed activation, so any repeat
 * blocks the rows that depend on that control.
 * @param {object[]} events
 */
export function findDuplicateActivations(events) {
  const seen = new Map();
  const dupes = [];
  for (const a of byEv(events, 'action')) {
    if (a.kind !== 'uia_invoke' && a.kind !== 'dom_click') continue;
    const key = `${a.kind}:${a.target}`;
    if (seen.has(key)) dupes.push(key);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return dupes;
}

const push = (arr, v) => {
  if (!arr.includes(v)) arr.push(v);
};

/**
 * Decide the three rows from one parsed run.
 * @param {{events: object[], errors: string[]}} log
 * @param {object} exp caller-supplied pins, budgets and expectations
 */
export function decide(log, exp) {
  const { events, errors } = log;
  const rowReasons = Object.fromEntries(ROWS.map((r) => [r, []]));
  const blocking = [];

  if (errors.length > 0) blocking.push(`event log is not fully parseable (${errors.length} bad line(s)): ${errors[0]}`);
  if (events.length === 0) blocking.push('event log contains no usable events: nothing was observed, so nothing can be claimed');

  const pins = checkPins(events, exp);
  const ownership = checkOwnership(events, exp);
  const deadlines = checkDeadlines(events, exp);
  const inputs = checkInputs(events, exp);
  for (const g of [pins, ownership, deadlines, inputs]) {
    if (!g.ok) blocking.push(...g.reasons);
  }

  // Anything the harness itself reported as an unexpected error fails the rows
  // it names, and fails everything when it names none.
  for (const e of byEv(events, 'error')) {
    if (e.row && ROWS.includes(e.row)) rowReasons[e.row].push(`harness error: ${e.message}`);
    else blocking.push(`harness error (${e.stage ?? 'unattributed'}): ${e.message}`);
  }

  const exited = byEv(events, 'app').find((a) => a.state === 'exited' && a.expected !== true);
  if (exited) blocking.push(`application exited during the run (stage ${exited.stage ?? 'unknown'})`);

  // A PowerShell harness can count zero assertion failures while non-terminating
  // error records went by unnoticed, so the record count is shipped in the log
  // and required to be exactly zero. An absent count is treated as unreported.
  const end = first(events, 'run_end');
  if (end && !(typeof end.ps_error_records === 'number' && end.ps_error_records === 0)) {
    blocking.push(`the run reported ${JSON.stringify(end.ps_error_records)} non-terminating PowerShell error record(s); a green assertion count can hide these, so nothing is claimed`);
  }

  if (dialogWasCompleted(events)) {
    blocking.push('the Open dialog was COMPLETED, not cancelled: project_open ran jobs.cancel_all(), so the overlap was destroyed and no row can be claimed');
  }
  for (const d of findDuplicateActivations(events)) {
    blocking.push(`control activated more than once (${d}): a retry after a possible click cannot be attributed`);
  }

  const cancel = byEv(events, 'action').find((a) => a.kind === 'dialog_cancel' && a.phase === 'window');
  if (!cancel || cancel.ok !== true) blocking.push('the measured dialog was never confirmed cancelled, so busy was never released through the supported path');

  const p0 = findP0Prime(events);
  const tOpen = p0.open?.ms ?? null;
  const tRefresh = p0.holds ? p0.nav.ms : null;
  const gone = p0.gone?.ms ?? null;
  const tClear = typeof gone === 'number' ? gone : null;

  // --- R-B66-1: an overlapping refresh does not re-enable the tokenless commands
  const r1 = rowReasons['R-B66-1'];
  if (!p0.holds) {
    r1.push(`P0' not satisfied: ${p0.reason}`);
  } else {
    const reads = byEv(events, 'controls').filter((c) => c.ms > tRefresh && (tClear === null || c.ms < tClear));
    if (reads.length < exp.minReads) {
      r1.push(`only ${reads.length} in-window control read(s); at least ${exp.minReads} are required`);
    } else {
      const span = reads[reads.length - 1].ms - reads[0].ms;
      if (span < exp.minReadSpanMs) r1.push(`in-window reads span ${span}ms, less than the required ${exp.minReadSpanMs}ms`);
      for (const c of reads) {
        if (c.dialog_present !== true) r1.push(`read at ${c.ms}ms did not confirm the dialog was still open`);
        for (const name of TOKENLESS_CONTROLS) {
          if (!(name in (c.items ?? {}))) r1.push(`read at ${c.ms}ms is missing control "${name}"`);
          else if (!isTrue(c.items[name])) r1.push(`control "${name}" was NOT disabled at ${c.ms}ms (value ${JSON.stringify(c.items[name])})`);
        }
      }
    }
  }

  // --- R-B66-2 (keydown guard only): edits stay refused through the overlap, proven by effect
  const r2 = rowReasons['R-B66-2'];
  if (!p0.holds) {
    r2.push(`P0' not satisfied: ${p0.reason}`);
  } else {
    const keys = byEv(events, 'action').filter((a) => a.kind === 'keydown' && a.target === '.' && a.ms > tRefresh && (tClear === null || a.ms < tClear));
    if (keys.length === 0) {
      r2.push('no "." edit key was dispatched inside the window, so no effect could be checked');
    } else {
      const dotKey = keys[0];
      if (dotKey.ok !== true) {
        r2.push(`"." keydown evaluation did not succeed, detail: ${dotKey.detail}`);
      }
      const markBefore = byEv(events, 'timeline_mark').filter((m) => m.ms < dotKey.ms && m.ms >= tRefresh);
      const markAfter = byEv(events, 'timeline_mark').filter((m) => m.ms > dotKey.ms + 50 && (tClear === null || m.ms < tClear));
      if (markBefore.length === 0 || markAfter.length === 0) {
        r2.push('the "." press was not properly bracketed by timeline marks (before and at least 50ms after)');
      } else {
        if (markBefore[markBefore.length - 1].clips !== markAfter[0].clips) r2.push('clip count changed after "." press');
        if (markBefore[markBefore.length - 1].playhead_left !== markAfter[0].playhead_left) r2.push('playhead position changed after "." press');
      }
    }
  }

  // --- R-B66-3: the counter returns to zero, nothing is wedged, project intact
  const r3 = rowReasons['R-B66-3'];
  const after = byEv(events, 'controls').filter((c) => tClear !== null && c.ms > tClear);
  if (after.length === 0) {
    r3.push('no control read after the dialog closed, so the release of busy was never observed');
  } else {
    for (const c of after) {
      for (const name of TOKENLESS_CONTROLS) {
        if (!(name in (c.items ?? {}))) r3.push(`post-cancel read at ${c.ms}ms is missing control "${name}"`);
        else if (!isFalse(c.items[name])) r3.push(`control "${name}" was still disabled after cancel at ${c.ms}ms (value ${JSON.stringify(c.items[name])})`);
      }
    }
  }
  const fin = first(events, 'final');
  const b0 = byEv(events, 'baseline').find((b) => b.tag === 'b0');
  const plan = first(events, 'plan_applied');
  if (!fin) r3.push('no final observation recorded after the window');
  if (!b0) r3.push('no b0 baseline recorded before the window');
  if (!plan) r3.push('no plan_applied observation: the applied timeline was never recorded, so the aftermath cannot be compared to it');
  else if (plan.clips !== 1) r3.push(`plan_applied.clips was ${plan.clips}, expected exactly 1 (the single-clip fixture)`);
  if (b0 && b0.clips !== 0) {
    blocking.push(`the timeline was not empty before the generation (${b0.clips} clip(s)): start_one_tap rejects a non-empty timeline, so the scenario never actually ran`);
  }
  if (fin && b0) {
    if (/Working/.test(String(fin.status_text ?? ''))) r3.push(`status line still shows Working after cancel: ${JSON.stringify(fin.status_text)}`);
    if (fin.same_project !== true) r3.push('the open project is not the one the window started with');
    if (!Number.isInteger(b0.rev) || !Number.isInteger(fin.rev)) {
      r3.push(`revision unreadable (b0=${JSON.stringify(b0.rev)}, after=${JSON.stringify(fin.rev)})`);
    } else {
      const delta = fin.rev - b0.rev;
      if (delta !== exp.revDeltaExpected) {
        r3.push(`revision advanced by ${delta}, expected exactly ${exp.revDeltaExpected} (the generation's single autosave)`);
      }
    }
    if (fin.project_writes !== exp.projectWritesExpected) {
      r3.push(`project.json changed ${fin.project_writes} time(s), expected exactly ${exp.projectWritesExpected}: a second change means something was edited during the window`);
    }
  }
  if (fin && plan && fin.clips !== plan.clips) {
    r3.push(`timeline holds ${fin.clips} clip(s) after cancel, expected the applied plan's ${plan.clips}`);
  }

  const blocked = blocking.length > 0;
  const rows = ROWS.map((id) => {
    const reasons = rowReasons[id];
    let status;
    if (blocked) status = STATUS.BLOCK;
    else if (reasons.length === 0) status = STATUS.PASS;
    else if (reasons.some((r) => r.startsWith("P0' not satisfied"))) status = STATUS.UNPROVEN;
    else status = STATUS.FAIL;
    return { id, status, reasons: blocked ? [...blocking, ...reasons] : reasons };
  });

  // Plan section 10: R-B66-1 without the base differential measures only
  // "buttons are disabled while a dialog is open", which is also true at base.
  const differential = exp.differentialObserved === true;
  const notes = [];
  if (!blocked && !differential) {
    for (const r of rows) {
      if ((r.id === 'R-B66-1' || r.id === 'R-B66-2') && r.status === STATUS.PASS) {
        r.status = STATUS.UNPROVEN;
        r.reasons.push('downgraded to UNPROVEN because no qualifying differential from the other arm was provided');
      }
    }
  }
  if (!p0.holds && !blocked) {
    notes.push(`P0' verdict: ${p0.reason}. Recorded as UNPROVEN, which is a finding about native event delivery, not a harness failure.`);
  }

  const overall = blocked
    ? STATUS.BLOCK
    : rows.every((r) => r.status === STATUS.PASS)
      ? STATUS.PASS
      : rows.some((r) => r.status === STATUS.FAIL)
        ? STATUS.FAIL
        : STATUS.UNPROVEN;

  return {
    overall,
    rows,
    notes,
    blocking,
    gates: { pins, ownership, deadlines, inputs },
    p0prime: { holds: p0.holds, reason: p0.holds ? null : p0.reason, t_dialog_open: tOpen, t_refresh_done: tRefresh, t_busy_clear: tClear },
    arm: first(events, 'run_start')?.arm ?? null,
  };
}

/** Flatten a verdict into the text form the run ledger records. */
export function formatVerdict(v) {
  const lines = [`overall: ${v.overall}`, `arm: ${v.arm ?? 'unknown'}`];
  const p = v.p0prime;
  lines.push(
    `P0': ${p.holds ? 'holds' : 'does not hold'} (t_dialog_open=${p.t_dialog_open} t_refresh_done=${p.t_refresh_done} t_busy_clear=${p.t_busy_clear})`,
  );
  for (const g of ['pins', 'ownership', 'deadlines', 'inputs']) {
    lines.push(`gate ${g}: ${v.gates[g].ok ? 'ok' : 'FAILED'}`);
    for (const r of v.gates[g].reasons) lines.push(`  - ${r}`);
  }
  for (const r of v.rows) {
    lines.push(`${r.id}: ${r.status}`);
    for (const reason of r.reasons) lines.push(`  - ${reason}`);
  }
  for (const b of v.blocking) lines.push(`blocking: ${b}`);
  for (const n of v.notes) lines.push(`note: ${n}`);
  return lines.join('\n');
}
