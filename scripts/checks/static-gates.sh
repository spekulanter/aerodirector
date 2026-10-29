#!/usr/bin/env bash
# Static gates for the native B controls acceptance harness (groups 1-5).
#
# Everything here is STATIC. It parses, hashes, diffs and runs the harness's own
# app-free self-test; it never launches the product, never builds it, never opens
# a GUI and never binds the product's CDP port, and it never touches owner media.
# It is therefore safe to run before any exclusive native GUI lease is granted.
#
# Usage: bash scripts/checks/static-gates.sh [BASE_SHA]
#   BASE_SHA defaults to origin/main resolved live, never to a stale hard-coded sha.
#
# Exit codes: 0 = every gate ran and passed, 1 = a gate failed OR a gate could not
# run. A skipped gate is reported as INCOMPLETE, never as PASS: at the previous
# head an absent powershell.exe silently downgraded the parse gate to a SKIP and
# the suite still printed RESULT: PASS.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO" || exit 2

if [ "${1:-}" != "" ]; then
  BASE="$1"
else
  BASE="$(git rev-parse origin/main 2>/dev/null || true)"
  if [ -z "$BASE" ]; then
    echo "RESULT: INCOMPLETE - origin/main could not be resolved and no BASE_SHA was given"
    exit 1
  fi
fi

HARNESS="scripts/native-ui-b-acceptance.ps1"
DOC="docs/native-ui-b-acceptance.md"
CHECKS="scripts/checks"

# A0 accepted evidence is frozen: it must stay byte-identical to these blobs.
A0_PS1_BLOB="5fc7223aeedff09c3397b7d2bd8ad865b669b8c1"
A0_MD_BLOB="4a70435b0f6e5ea57fc6166dfdf025b5e5be4fa2"

FAIL=0
SKIP=0
PASSN=0
# Unique per-invocation temp names: fixed /tmp/*.out names meant two concurrent
# gate runs overwrote each other's evidence.
TMPD="$(mktemp -d 2>/dev/null || echo /tmp/adgates-$$)"
trap 'rm -rf "$TMPD"' EXIT
pass() { PASSN=$((PASSN + 1)); printf 'PASS %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL %s | %s\n' "$1" "$2"; }
skip() { SKIP=$((SKIP + 1)); printf 'SKIP %s | %s\n' "$1" "$2"; }

echo "== static gates =="
echo "   repo:  $REPO"
echo "   base:  $BASE"
echo "   head:  $(git rev-parse HEAD 2>/dev/null || echo unknown)"
echo

# 1. Required files present.
for f in "$HARNESS" "$DOC" "$CHECKS/ps-argmode-scan.py" "$CHECKS/scanner-selftest.py" \
         "$CHECKS/selftest-argmode.ps1" "$CHECKS/parse-check.ps1" "$CHECKS/command-resolution.ps1"; do
  if [ -f "$f" ]; then pass "present: $f"; else fail "present: $f" "missing"; fi
done

# 2. ASCII only, for .ps1 ONLY. PowerShell 5.1 decodes a BOM-less .ps1 with the
#    ANSI codepage, so a non-ASCII byte silently corrupts a string or a regex.
#    Markdown is excluded on purpose: docs/ROADMAP.md, docs/PLAN.md and README.md
#    all carry typographic characters, so ASCII-only is not this repo's prose
#    convention and enforcing it here would be a false gate.
for f in "$HARNESS" "$CHECKS/parse-check.ps1" "$CHECKS/command-resolution.ps1" "$CHECKS/selftest-argmode.ps1"; do
  if LC_ALL=C grep -qP '[\x80-\xFF]' "$f" 2>/dev/null; then
    fail "ascii only (.ps1): $f" "$(LC_ALL=C grep -cP '[\x80-\xFF]' "$f") line(s) contain non-ASCII bytes"
  else
    pass "ascii only (.ps1): $f"
  fi
done

# 3. No UTF-8 BOM.
for f in "$HARNESS" "$DOC" "$CHECKS/parse-check.ps1" "$CHECKS/command-resolution.ps1"; do
  if [ "$(head -c 3 "$f" | od -An -tx1 | tr -d ' ')" = "efbbbf" ]; then
    fail "no BOM: $f" "file starts with a UTF-8 BOM"
  else
    pass "no BOM: $f"
  fi
done

# 4. LF only, matching the frozen A0 harness; no trailing whitespace; final newline.
for f in "$HARNESS" "$DOC" "$CHECKS/parse-check.ps1" "$CHECKS/command-resolution.ps1" "$CHECKS/ps-argmode-scan.py" \
         "$CHECKS/scanner-selftest.py" "$CHECKS/selftest-argmode.ps1" "$CHECKS/static-gates.sh"; do
  [ -f "$f" ] || continue
  if grep -q $'\r$' "$f"; then fail "lf endings: $f" "CRLF line(s) present"; else pass "lf endings: $f"; fi
  if grep -nq ' $' "$f"; then fail "no trailing whitespace: $f" "$(grep -c ' $' "$f") line(s)"; else pass "no trailing whitespace: $f"; fi
  if [ -n "$(tail -c 1 "$f")" ]; then fail "final newline: $f" "file does not end with a newline"; else pass "final newline: $f"; fi
done

# 5. Argument-mode operator scan, and its own rigorous self-test.
if command -v python3 >/dev/null 2>&1; then
  if python3 "$CHECKS/ps-argmode-scan.py" "$HARNESS" "$CHECKS/parse-check.ps1" "$CHECKS/command-resolution.ps1" "$CHECKS/selftest-argmode.ps1" >"$TMPD/argmode-harness.out" 2>&1; then
    # selftest-argmode.ps1 is deliberately buggy, so a clean exit here is wrong.
    fail "argument-mode scan" "the deliberately buggy fixture was not reported"
  else
    rc=$?
    if [ "$rc" -eq 1 ]; then
      # Only the fixture's marked BUG lines may appear; the harness and
      # parse-check must contribute nothing.
      if grep -q "^$HARNESS:" $TMPD/argmode-harness.out || grep -q "^$CHECKS/parse-check.ps1:" $TMPD/argmode-harness.out; then
        fail "argument-mode scan" "the harness or parse-check was flagged; see $TMPD/argmode-harness.out"
      else
        pass "argument-mode scan (harness and parse-check clean; exit 1 is the buggy fixture only)"
      fi
    else
      fail "argument-mode scan" "scanner exited $rc, which is a usage/internal error, not a finding"
    fi
  fi
  if python3 "$CHECKS/ps-argmode-scan.py" "$HARNESS" >/dev/null 2>&1; then
    pass "argument-mode scan on the harness alone"
  else
    fail "argument-mode scan on the harness alone" "see the sites listed by the scanner"
  fi
  # The self-test asserts the exact reported line set, the exact exit code, and
  # that a crash or a usage error is not laundered into a pass.
  if python3 "$CHECKS/scanner-selftest.py"; then
    pass "scanner self-test (exact line set, exact exit codes, crash rejected)"
  else
    fail "scanner self-test" "see the assertions above"
  fi
else
  skip "argument-mode scan + self-test" "python3 not available"
fi

# 6. A0 frozen evidence is untouched, by git blob identity.
a0_ps1_now="$(git hash-object scripts/native-ui-smoke.ps1 2>/dev/null)"
a0_md_now="$(git hash-object docs/native-ui-smoke.md 2>/dev/null)"
if [ "$a0_ps1_now" = "$A0_PS1_BLOB" ]; then pass "A0 frozen blob: scripts/native-ui-smoke.ps1"; else
  fail "A0 frozen blob: scripts/native-ui-smoke.ps1" "got '${a0_ps1_now:-unreadable}', expected $A0_PS1_BLOB"; fi
if [ "$a0_md_now" = "$A0_MD_BLOB" ]; then pass "A0 frozen blob: docs/native-ui-smoke.md"; else
  fail "A0 frozen blob: docs/native-ui-smoke.md" "got '${a0_md_now:-unreadable}', expected $A0_MD_BLOB"; fi

# 7. Diff scope: scripts and docs only. No Rust, TypeScript, UI product code,
#    bindings or dependency manifest may change.
if git rev-parse --verify --quiet "$BASE" >/dev/null; then
  CHANGED="$(git diff --name-only "$BASE" 2>/dev/null)"
  UNTRACKED="$(git ls-files --others --exclude-standard 2>/dev/null)"
  ALL="$(printf '%s\n%s\n' "$CHANGED" "$UNTRACKED" | sed '/^$/d' | sort -u)"
  echo "-- changed vs base --"
  printf '%s\n' "$ALL" | sed 's/^/   /'
  BAD="$(printf '%s\n' "$ALL" | grep -vE '^(scripts/native-ui-b-acceptance\.ps1|docs/native-ui-b-acceptance\.md|scripts/checks/)' || true)"
  if [ -n "$BAD" ]; then fail "diff scope" "unexpected path(s): $(printf '%s ' $BAD)"; else
    pass "diff scope: only the B acceptance harness, its doc and scripts/checks/"; fi
  FORBID="$(printf '%s\n' "$ALL" | grep -E '(\.rs$|^apps/|^crates/|bindings\.ts$|Cargo\.(toml|lock)$|package\.json$|pnpm-lock\.yaml$)' || true)"
  if [ -n "$FORBID" ]; then fail "no product or dependency change" "$(printf '%s ' $FORBID)"; else
    pass "no product, binding or dependency change"; fi
else
  fail "diff scope" "base $BASE not resolvable in this clone"
fi

# 8. Privacy: no owner path, media name, size, mtime or digest in what gets
#    committed. The run-scoped witnesses that do carry owner digests live in the
#    run directory outside the repo and are never committed. Scans the WORKING
#    TREE, not HEAD, so uncommitted edits are covered too.
#    The pattern is assembled from parts so this gate does not match its own
#    source line, which is what a literal pattern here did.
PP1='DJI_[A-Z0-9]'
PP2='\.MP''4'
PP3='[0-9a-''f]{64}'
PP4='C:\\Users\\[^ ]'
PRIVACY_RE="$PP1|$PP2|$PP3|$PP4"
if grep -rnIE "$PRIVACY_RE" "$HARNESS" "$DOC" "$CHECKS" >$TMPD/privacy.out 2>&1; then
  fail "privacy: no owner media identity in committed files" "see $TMPD/privacy.out"
else
  pass "privacy: no owner media name, digest or user path in committed files"
fi

# 9. PowerShell parse gate + the harness's own app-free regressions. Both need
#    powershell.exe; if it is absent the suite is INCOMPLETE, not PASS.
if command -v powershell.exe >/dev/null 2>&1; then
  WINREPO="$(printf '%s' "$REPO" | sed 's#^/mnt/c/#C:\\#; s#/#\\#g')"
  echo "-- powershell parse (parses only; never executes the harness flow) --"
  if powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${WINREPO}\\scripts\\checks\\parse-check.ps1" -Repo "$WINREPO" 2>$TMPD/parse.err; then
    pass "powershell parse-check"
  else
    fail "powershell parse-check" "see the parser output above and $TMPD/parse.err"
  fi
  # Unexpected PowerShell errors during the parse gate are themselves a failure.
  if grep -qiE 'Exception|ParserError|not recognized|Cannot convert' $TMPD/parse.err 2>/dev/null; then
    fail "no unexpected PowerShell errors in parse-check stderr" "$(head -c 300 $TMPD/parse.err)"
  else
    pass "no unexpected PowerShell errors in parse-check stderr"
  fi

  echo "-- harness app-free self-test (no app, no build, no GUI, no product CDP port) --"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${WINREPO}\\scripts\\native-ui-b-acceptance.ps1" -SelfTest >$TMPD/selftest.out 2>$TMPD/selftest.err
  st_rc=$?
  tail -n 3 $TMPD/selftest.out | sed 's/^/   /'
  if [ "$st_rc" -eq 0 ]; then
    pass "harness app-free self-test (B1-B5, N6, N7 regressions)"
  else
    fail "harness app-free self-test" "exit $st_rc; see $TMPD/selftest.out"
  fi
  grep -E '^(PASS|FAIL) ' $TMPD/selftest.out | sed 's/^/   /' | tail -n 60 >/dev/null
  if grep -qiE 'Exception|not recognized|Cannot convert|The term ' $TMPD/selftest.err 2>/dev/null; then
    fail "no unexpected PowerShell errors during the self-test" "$(head -c 300 $TMPD/selftest.err)"
  else
    pass "no unexpected PowerShell errors during the self-test"
  fi
  echo "-- AST command resolution (reflects the harness; never executes it) --"
  if powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${WINREPO}\\scripts\\checks\\command-resolution.ps1" -Repo "$WINREPO" >"$TMPD/cmdres.out" 2>"$TMPD/cmdres.err"; then
    tail -n 2 "$TMPD/cmdres.out" | sed 's/^/   /'
    pass "AST command resolution (every command name resolves)"
  else
    cat "$TMPD/cmdres.out" | sed 's/^/   /'
    fail "AST command resolution" "unresolved or missing command names; see output above"
  fi
  if grep -qiE 'Exception|not recognized|Cannot convert' "$TMPD/cmdres.err" 2>/dev/null; then
    fail "no unexpected PowerShell errors in command-resolution stderr" "$(head -c 300 "$TMPD/cmdres.err")"
  else
    pass "no unexpected PowerShell errors in command-resolution stderr"
  fi
else
  skip "powershell parse-check" "powershell.exe not on PATH from this shell"
  skip "harness app-free self-test" "powershell.exe not on PATH from this shell"
  skip "AST command resolution" "powershell.exe not on PATH from this shell"
fi

echo
echo "gate verdict lines: pass=$PASSN fail=$FAIL skip=$SKIP"
echo "(these are verdict LINES, not independent gate cases: the parse-check child and"
echo " the self-test child each contribute their own PASS lines to the raw output)"
if [ "$FAIL" -gt 0 ]; then
  echo "RESULT: FAIL ($FAIL gate(s))"
  exit 1
fi
if [ "$SKIP" -gt 0 ]; then
  echo "RESULT: INCOMPLETE ($SKIP gate(s) could not run; a skipped gate is never a pass)"
  exit 1
fi
echo "RESULT: PASS (all static gates ran and passed)"
exit 0
