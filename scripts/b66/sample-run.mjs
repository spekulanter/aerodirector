// The canonical sample run used by the offline suites. It doubles as the
// executable definition of the event schema that scripts/native-ui-b66-busy.ps1
// must emit: if the harness writes a field name that is not here, the parser
// will not see it, and the rows will BLOCK rather than silently pass.
// Not a test file; imported by verdict.test.mjs and parse-run.test.mjs.

import { TOKENLESS_CONTROLS } from './verdict.mjs';

export const BASE = 'f9599f189435bb74d08877938a62a81edecca8cb';
export const HEAD = '57b9f9dcc2e2931bceaefd697f0f0a4052aff952';
export const SCRIPT = 'a'.repeat(64);
export const PORT = 9461;
export const ROOT = 'C:/dev/aerodirector-reviews/b-busy-native-proof';
export const PHASES = ['cdp_connect', 'dialog_open', 'window_poll', 'dialog_cancel'];
// Gate names the harness must emit; parse-run.mjs requires exactly these.
export const INPUTS = ['exe_path', 'cdp_port_free', 'fixture_project', 'fixture_media', 'fixture_cache'];

export const disabledAll = (v) => Object.fromEntries(TOKENLESS_CONTROLS.map((c) => [c, v]));

/** A run that genuinely observed the overlap and everything it claims. */
export function goodRun() {
  return [
    { ev: 'run_start', ms: 0, arm: 'head', head: HEAD, base: BASE, product_head: HEAD, script_sha256: SCRIPT,
      dirty: 0, exe_kind: 'supplied', exe_sha256: '0000000000000000000000000000000000000000000000000000000000000000', cdp_port: PORT, run_root: `${ROOT}/run-1`,
    },
    ...INPUTS.map((name, i) => ({ ev: 'gate', ms: 1 + i, name, ok: true, detail: 'validated' })),
    { ev: 'app', ms: 100, state: 'launched', pid: 4242 },
    { ev: 'timing', ms: 200, phase: 'cdp_connect', elapsed_ms: 900, budget_ms: 20000, exceeded: false },
    // Setup: load the disposable fixture project through its own native dialog.
    // That dialog IS completed, which is legitimate here and must never be
    // confused with completing the measured window's dialog.
    { ev: 'action', ms: 3000, phase: 'setup', kind: 'uia_invoke', target: 'Open Project', ok: true },
    { ev: 'dialog', ms: 3500, phase: 'setup', state: 'open' },
    { ev: 'action', ms: 4000, phase: 'setup', kind: 'dialog_complete', target: 'Open', ok: true },
    { ev: 'dialog', ms: 4500, phase: 'setup', state: 'gone' },
    {
      ev: 'baseline', ms: 5000, tag: 'b0', rev: 4, clips: 0, status_text: 'Saved rev 4',
      project_sha256: 'c'.repeat(64),
    },
    { ev: 'action', ms: 8000, phase: 'setup', kind: 'uia_invoke', target: 'Generate', ok: true },
    { ev: 'timing', ms: 9500, phase: 'dialog_open', elapsed_ms: 1200, budget_ms: 25000, exceeded: false },
    // The measured window: Open clicked while the generation still runs.
    { ev: 'action', ms: 9800, phase: 'window', kind: 'dom_click', target: 'Open', ok: true },
    { ev: 'probe', ms: 9900, phase: 'window', dialog_present: true, onetap: true, inflight: true, studio: false },
    { ev: 'dialog', ms: 10000, phase: 'window', state: 'open' },
    { ev: 'timing', ms: 10100, phase: 'window_poll', elapsed_ms: 2000, budget_ms: 60000, exceeded: false },
    { ev: 'nav', ms: 12000, from: 'OneTap', to: 'Studio', dialog_present: true },
    { ev: 'plan_applied', ms: 12100, clips: 1 },
    { ev: 'controls', ms: 12500, scope: '.TopBar-actions', dialog_present: true, items: disabledAll(true) },
    { ev: 'timeline_mark', ms: 12600, clips: 1, playhead_left: '0px' },
    { ev: 'controls', ms: 13500, scope: '.TopBar-actions', dialog_present: true, items: disabledAll(true) },
    { ev: 'action', ms: 13600, phase: 'window', kind: 'keydown', target: '.', ok: true },
    { ev: 'controls', ms: 14600, scope: '.TopBar-actions', dialog_present: true, items: disabledAll(true) },
    { ev: 'timeline_mark', ms: 14700, clips: 1, playhead_left: '0px' },
    { ev: 'timing', ms: 15000, phase: 'dialog_cancel', elapsed_ms: 300, budget_ms: 15000, exceeded: false },
    { ev: 'action', ms: 15000, phase: 'window', kind: 'dialog_cancel', target: 'Cancel', ok: true },
    { ev: 'dialog', ms: 15200, phase: 'window', state: 'gone' },
    { ev: 'controls', ms: 15600, scope: '.TopBar-actions', dialog_present: false, items: disabledAll(false) },
    {
      ev: 'final', ms: 16000, rev: 5, clips: 1, status_text: 'Saved rev 5',
      same_project: true, project_writes: 1,
    },
    { ev: 'cleanup', ms: 16500, killed_matching_port: 2, killed_other: 0, touched_foreign: false },
    { ev: 'run_end', ms: 17000, elapsed_ms: 60000, failures: 0, ps_error_records: 0 },
  ];
}

/** Default expectations matching goodRun(). */
export function expectations(over = {}) {
  return {
    base: BASE,
    head: HEAD,
    productHead: HEAD,
    exeSha256: '0000000000000000000000000000000000000000000000000000000000000000',
    scriptSha256: SCRIPT,
    cdpPort: PORT,
    evidenceRoot: ROOT,
    arm: 'head',
    deadlineMs: 900000,
    requiredPhases: PHASES,
    requiredInputs: INPUTS,
    minReads: 3,
    minReadSpanMs: 2000,
    revDeltaExpected: 1,
    projectWritesExpected: 1,
    differentialObserved: false,
    ...over,
  };
}
