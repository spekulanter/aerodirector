#!/usr/bin/env node
// Offline driver for the PR #66 busy-overlap verdict. Reads a harness event log
// and decides R-B66-1/2/3. No app, no GUI, no network, no build, no deps.
//
//   node scripts/b66/parse-run.mjs --events <run>/events.jsonl \
//        --script scripts/native-ui-b66-busy.ps1 --arm head \
//        --base f9599f1... --head 57b9f9d... --port 9461 \
//        --evidence-root C:/dev/aerodirector-reviews/b-busy-native-proof
//
// Expectations come from the caller, never from the run: a harness that lied
// about its own pins would otherwise be believed. The script digest is
// recomputed from the file on disk so it cannot be typed wrong or stale.
// Exit code is the verdict, so a ledger cannot misread it:
//   0 PASS, 1 FAIL, 2 UNPROVEN, 3 BLOCK, 4 usage error.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { STATUS, decide, formatVerdict, parseEvents } from './verdict.mjs';

const EXIT = { [STATUS.PASS]: 0, [STATUS.FAIL]: 1, [STATUS.UNPROVEN]: 2, [STATUS.BLOCK]: 3 };
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
export const REQUIRED_PHASES = ['cdp_connect', 'dialog_open', 'window_poll', 'dialog_cancel'];
// Must match the gate names the harness emits in Preflight/Preflight-Ui. An
// input the harness never validated is treated as an input that failed.
export const REQUIRED_INPUTS = ['exe_path', 'cdp_port_free', 'fixture_project', 'fixture_media', 'fixture_cache'];
/** Practical ceiling for one whole native run, including its bounded waits. */
export const DEFAULT_DEADLINE_MS = 900000;

export const USAGE = [
  'usage: parse-run.mjs --events F --script F --arm head|base --base SHA40 [--head SHA40]',
  '                     --port N --evidence-root DIR [--deadline-ms N] [--differential-file F] [--out F]',
].join('\n');

/** Thrown, not exited, so the suite can assert on bad invocations. */
export class UsageError extends Error {}

function usage(msg) {
  throw new UsageError(msg);
}

function parseArgv(argv) {
  const out = { deadlineMs: DEFAULT_DEADLINE_MS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) usage(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--events': out.events = next(); break;
      case '--script': out.script = next(); break;
      case '--arm': out.arm = next(); break;
      case '--base': out.base = next(); break;
      case '--head': out.head = next(); break;
      case '--product-head': out.productHead = next(); break;
      case '--exe-sha256': out.exeSha256 = next(); break;
      case '--port': out.port = Number(next()); break;
      case '--evidence-root': out.evidenceRoot = next(); break;
      case '--deadline-ms': out.deadlineMs = Number(next()); break;
      case '--differential-file': out.differentialFile = next(); break;
      case '--out': out.out = next(); break;
      default: usage(`unknown argument ${a}`);
    }
  }
  return out;
}

/** Validate the caller's own inputs before any run is trusted. */
export function validateArgs(a) {
  const problems = [];
  for (const k of ['events', 'script', 'arm', 'base', 'port', 'evidenceRoot', 'exeSha256']) {
    if (a[k] === undefined || a[k] === '') problems.push(`missing --${k.replace(/([A-Z])/g, '-$1').toLowerCase()}`);
  }
  if (a.arm !== 'head' && a.arm !== 'base') problems.push(`--arm must be head or base, got ${JSON.stringify(a.arm)}`);
  if (a.arm === 'head' && !HEX40.test(String(a.productHead))) problems.push('--product-head must be a full 40-hex sha when --arm head');
  if (!HEX40.test(String(a.base))) problems.push('--base must be a full 40-hex sha');
  if (!HEX64.test(String(a.exeSha256))) problems.push('--exe-sha256 must be a full 64-hex sha');
  if (!Number.isInteger(a.port) || a.port <= 0 || a.port > 65535) problems.push(`--port must be an integer 1-65535, got ${JSON.stringify(a.port)}`);
  const deadline = a.deadlineMs ?? DEFAULT_DEADLINE_MS;
  if (!Number.isFinite(deadline) || deadline <= 0) problems.push(`--deadline-ms must be a positive number, got ${JSON.stringify(a.deadlineMs)}`);
  return problems;
}

/**
 * The differential is what makes R-B66-1 about PR #66 rather than about dialogs.
 * It is only "observed" when the other arm produced a decidable verdict file.
 */
export function checkDifferential(file, thisArm, expArgs) {
  if (!file) return { observed: false, reason: 'no --differential-file: the other arm was not run' };
  let otherRaw;
  try {
    otherRaw = readFileSync(file, 'utf8');
  } catch (e) {
    return { observed: false, reason: `--differential-file is unreadable: ${e.message}` };
  }
  const otherLog = parseEvents(otherRaw.split(/\r?\n/));
  
  const otherRs = otherLog.events.find(e => e.ev === 'run_start');
  if (!otherRs) return { observed: false, reason: 'other arm events lack run_start' };
  
  if (otherRs.arm === thisArm) return { observed: false, reason: `--differential-file is the same arm (${thisArm}), not the other one` };
  if (otherRs.script_sha256 !== expArgs.scriptSha256) return { observed: false, reason: `other arm script_sha256 mismatch` };
  if (otherRs.exe_sha256 !== expArgs.exeSha256) return { observed: false, reason: `other arm exe_sha256 mismatch` };
  
  // Decide the other arm
  const otherVerdict = decide(otherLog, { ...expArgs, arm: otherRs.arm, differentialObserved: true, productHead: otherRs.product_head });
  
  if (otherVerdict.overall === STATUS.BLOCK) return { observed: false, reason: `the ${otherRs.arm} arm was BLOCK` };
  
  if (otherRs.arm === 'base') {
    if (!otherVerdict.p0prime.holds) return { observed: false, reason: 'base arm P0 prime did not hold' };
    const r1 = otherVerdict.rows.find(r => r.id === 'R-B66-1');
    if (!r1 || r1.status !== STATUS.FAIL || !r1.reasons.some(r => r.includes('was NOT disabled'))) {
      return { observed: false, reason: 'base arm R-B66-1 did not FAIL on disabled loss' };
    }
    const marks = otherLog.events.filter(e => e.ev === 'timeline_mark' && e.phase === 'window');
    if (marks.length >= 2) {
      if (marks[0].playhead_left === marks[marks.length - 1].playhead_left) {
        return { observed: false, reason: 'base arm . press did not change playhead' };
      }
    }
  }

  return { observed: true, reason: `${otherRs.arm} arm differential conditions met` };
}

export function main(argv = process.argv.slice(2)) {
  try {
    return runMain(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`error: ${e.message}`);
      console.error(USAGE);
      return 4;
    }
    throw e;
  }
}

function runMain(argv) {
  const a = parseArgv(argv);
  const problems = validateArgs(a);
  if (problems.length > 0) usage(problems.join('; '));

  let scriptSha256;
  try {
    scriptSha256 = createHash('sha256').update(readFileSync(a.script)).digest('hex');
  } catch (e) {
    usage(`cannot hash --script ${a.script}: ${e.message}`);
  }

  let raw;
  try {
    raw = readFileSync(a.events, 'utf8');
  } catch (e) {
    usage(`cannot read --events ${a.events}: ${e.message}`);
  }

  const log = parseEvents(raw.split(/\r?\n/));
  
  const expArgs = {
    base: a.base,
    productHead: a.arm === 'head' ? a.productHead : a.base,
    exeSha256: a.exeSha256,
    scriptSha256,
    cdpPort: a.port,
    evidenceRoot: a.evidenceRoot,
    arm: a.arm,
    deadlineMs: a.deadlineMs,
    requiredPhases: REQUIRED_PHASES,
    requiredInputs: REQUIRED_INPUTS,
    minReads: 3,
    minReadSpanMs: 2000,
    revDeltaExpected: 1,
    projectWritesExpected: 1,
  };

  const diff = checkDifferential(a.differentialFile, a.arm, expArgs);
  
  const verdict = decide(log, {
    ...expArgs,
    differentialObserved: diff.observed,
  });

  const payload = {
    ...verdict,
    script_sha256_recomputed: scriptSha256,
    differential: diff,
    parse_errors: log.errors,
    events_parsed: log.events.length,
  };
  console.log(formatVerdict(verdict));
  console.log(`differential: ${diff.observed ? 'observed' : 'NOT observed'} (${diff.reason})`);
  console.log(`script sha256 (recomputed): ${scriptSha256}`);
  console.log(`events parsed: ${log.events.length}, unparseable lines: ${log.errors.length}`);
  if (a.out) {
    writeFileSync(a.out, JSON.stringify(payload, null, 2) + '\n');
    console.log(`verdict written: ${a.out}`);
  }
  return EXIT[verdict.overall];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
