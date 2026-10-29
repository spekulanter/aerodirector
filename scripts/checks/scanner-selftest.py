#!/usr/bin/env python3
"""Rigorous self-test for ps-argmode-scan.py.

The previous gate accepted ANY non-zero exit from the scanner on the fixture, so
a Python traceback, a usage error or a missing file all counted as PASS, and the
reported lines were never checked. A scanner that crashed, or that also flagged
valid code, still passed.

This replaces that with real assertions:
  1. The expected line set is DERIVED from '# BUG' / '# OK' markers inside the
     fixture itself, so the expectation cannot drift into merely agreeing with
     whatever the scanner emits.
  2. Every '# BUG' line must be reported; no '# OK' line may be.
  3. The CLI exit code must be exactly 1 on the buggy fixture -- not 0, not 2.
  4. A clean file must exit exactly 0.
  5. A missing file must exit exactly 2 (an internal/usage error must never be
     laundered into a finding, nor into a pass).
  6. No usage (zero-argument) invocation may exit 0 or 1.

Exit 0 = every assertion held, 1 = an assertion failed, 2 = harness error.
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SCANNER = os.path.join(HERE, 'ps-argmode-scan.py')
FIXTURE = os.path.join(HERE, 'selftest-argmode.ps1')

FAILURES = []


def check(ok, label, detail=''):
    if ok:
        print('PASS %s%s' % (label, (' | ' + detail) if detail else ''))
    else:
        print('FAIL %s%s' % (label, (' | ' + detail) if detail else ''))
        FAILURES.append(label)
    return ok


def marker_lines(path, marker):
    """Line numbers carrying a trailing '# BUG' / '# OK' marker.

    Pure-comment lines are skipped, so the explanatory header that documents the
    marker convention cannot itself be mistaken for a case."""
    out = set()
    with open(path, encoding='utf-8') as fh:
        for i, line in enumerate(fh, 1):
            if line.lstrip().startswith('#'):
                continue
            if re.search(r'#\s*' + marker + r'\b', line):
                out.add(i)
    return out


def reported_lines(path):
    """Run the scanner as a CLI and parse its stable LINES: report."""
    proc = subprocess.run(
        [sys.executable, SCANNER, path],
        capture_output=True, text=True,
    )
    lines = set()
    m = re.search(r'^LINES:\s*(.*)$', proc.stdout, re.MULTILINE)
    if m and m.group(1).strip() not in ('', '(none)'):
        for item in m.group(1).split(','):
            item = item.strip()
            if not item:
                continue
            _, _, ln = item.rpartition(':')
            if ln.isdigit():
                lines.add(int(ln))
    return proc.returncode, lines, proc.stdout, proc.stderr


def main():
    for p in (SCANNER, FIXTURE):
        if not os.path.isfile(p):
            sys.stderr.write('self-test harness error: missing %s\n' % p)
            return 2

    expected_bug = marker_lines(FIXTURE, 'BUG')
    expected_ok = marker_lines(FIXTURE, 'OK')
    known_fp = marker_lines(FIXTURE, 'KNOWN-FP')
    check(len(expected_bug) >= 8, 'fixture has enough BUG cases',
          'bug lines=%d ok lines=%d known-fp lines=%d'
          % (len(expected_bug), len(expected_ok), len(known_fp)))
    check(not (expected_bug & expected_ok) and not (known_fp & (expected_bug | expected_ok)),
          'fixture markers are unambiguous', 'a line must not carry two markers')

    rc, got, out, err = reported_lines(FIXTURE)

    # 3. exit code must be exactly 1 -- a crash (2) or a pass (0) is a failure.
    check(rc == 1, 'scanner exits exactly 1 on the buggy fixture', 'rc=%d' % rc)
    check('Traceback' not in err and 'Traceback' not in out,
          'scanner did not crash on the fixture', (err.strip()[:200] or 'no stderr'))

    # 2. exact line-set equality, derived from the fixture markers.
    missing = sorted(expected_bug - got)
    # KNOWN-FP lines are the scanner's own disclosed defect: they MUST be reported
    # today, so the suite fails if that behaviour silently changes in either
    # direction. They are excluded from the false-positive check.
    fp_missing = sorted(known_fp - got)
    extra = sorted(got - expected_bug - known_fp)
    check(not missing, 'every # BUG line is reported',
          'missing=%s' % (missing or 'none'))
    check(not fp_missing, 'every # KNOWN-FP line is still reported (disclosed defect tracked)',
          'missing=%s' % (fp_missing or 'none'))
    check(not extra, 'no # OK line is reported (no false positive)',
          'unexpected=%s' % (extra or 'none'))
    check(got == (expected_bug | known_fp),
          'reported line set equals the fixture BUG set plus the KNOWN-FP set',
          'reported=%s expected=%s' % (sorted(got), sorted(expected_bug | known_fp)))

    # The three "CORRECT" forms the reviewer called out by name must be absent.
    for label, needle in (('parenthesised Say', "Say ('app exited during '"),
                          ('assignment RHS', "$js = '(()=>{const el='"),
                          ('parenthesised argument', '[void](Assert $true (')):
        ln = None
        with open(FIXTURE, encoding='utf-8') as fh:
            for i, line in enumerate(fh, 1):
                if needle in line:
                    ln = i
                    break
        check(ln is not None and ln not in got,
              'correct form not flagged: %s' % label, 'line=%s' % ln)

    # 4. a clean file must exit exactly 0.
    clean = os.path.join(HERE, 'selftest-clean.ps1')
    wrote = False
    if not os.path.isfile(clean):
        with open(clean, 'w', encoding='utf-8') as fh:
            fh.write("$a = 'x' + $b\nSay ('y' + $a)\nDomWait ('z' + $a) 12\n")
        wrote = True
    try:
        rc2, got2, _, err2 = reported_lines(clean)
        check(rc2 == 0, 'scanner exits exactly 0 on a clean file', 'rc=%d' % rc2)
        check(not got2, 'clean file reports no lines', 'got=%s' % (sorted(got2) or 'none'))
        check('Traceback' not in err2, 'scanner did not crash on the clean file')
    finally:
        if wrote and os.path.isfile(clean):
            os.remove(clean)

    # 5. a missing file must exit exactly 2, never 0 or 1.
    proc = subprocess.run([sys.executable, SCANNER, os.path.join(HERE, 'no-such-file.ps1')],
                          capture_output=True, text=True)
    check(proc.returncode == 2, 'missing file exits exactly 2 (not laundered)',
          'rc=%d' % proc.returncode)

    # 6. a zero-argument invocation must not look like a result.
    proc = subprocess.run([sys.executable, SCANNER], capture_output=True, text=True)
    check(proc.returncode == 2, 'no-argument invocation exits exactly 2',
          'rc=%d' % proc.returncode)

    print('')
    if FAILURES:
        print('RESULT: FAIL (%d assertion(s)): %s' % (len(FAILURES), '; '.join(FAILURES)))
        return 1
    print('RESULT: PASS (scanner self-test, all assertions held)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
