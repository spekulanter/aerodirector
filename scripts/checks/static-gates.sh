#!/usr/bin/env bash
# Static gates for the native B controls acceptance harness (groups 1-5).
#
# Everything here is STATIC. It parses, hashes and diffs; it never launches the
# app, never builds, never opens a GUI or a CDP port and never touches owner
# media. It is therefore safe to run before any exclusive native GUI lease is
# granted, and it is what a reviewer should run before cross-reviewing the diff.
#
# Usage: bash scripts/checks/static-gates.sh [BASE_SHA]
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO" || exit 2
BASE="${1:-f9599f189435bb74d08877938a62a81edecca8cb}"

HARNESS="scripts/native-ui-b-acceptance.ps1"
DOC="docs/native-ui-b-acceptance.md"
CHECKS="scripts/checks"

# A0 accepted evidence is frozen: it must stay byte-identical to these blobs.
A0_PS1_BLOB="5fc7223aeedff09c3397b7d2bd8ad865b669b8c1"
A0_MD_BLOB="4a70435b0f6e5ea57fc6166dfdf025b5e5be4fa2"

FAIL=0
pass() { printf 'PASS %s\n' "$1"; }
fail() { printf 'FAIL %s | %s\n' "$1" "$2"; FAIL=$((FAIL + 1)); }

echo "== static gates: base ${BASE} =="
echo

# 1. Every file this task may change exists.
for f in "$HARNESS" "$DOC" "$CHECKS/ps-argmode-scan.py" "$CHECKS/parse-check.ps1"; do
  if [ -f "$f" ]; then pass "present: $f"; else fail "present: $f" "missing"; fi
done

# 2. ASCII only, for .ps1 ONLY. PowerShell 5.1 decodes a BOM-less .ps1 with the
#    ANSI codepage, so a non-ASCII byte silently corrupts a string or a regex.
#    Markdown is deliberately excluded: docs/ROADMAP.md, docs/PLAN.md and
#    README.md all carry typographic characters, so ASCII-only is not this
#    repo's convention for prose and enforcing it here would be a false gate.
for f in "$HARNESS" "$CHECKS/parse-check.ps1" "$CHECKS/selftest-argmode.ps1"; do
  if LC_ALL=C grep -qP '[\x80-\xFF]' "$f" 2>/dev/null; then
    n=$(LC_ALL=C grep -cP '[\x80-\xFF]' "$f")
    fail "ascii only (.ps1): $f" "${n} line(s) contain non-ASCII bytes"
  else
    pass "ascii only (.ps1): $f"
  fi
done

# 3. No UTF-8 BOM.
for f in "$HARNESS" "$DOC" "$CHECKS/parse-check.ps1"; do
  if [ "$(head -c 3 "$f" | od -An -tx1 | tr -d ' ')" = "efbbbf" ]; then
    fail "no BOM: $f" "file starts with a UTF-8 BOM"
  else
    pass "no BOM: $f"
  fi
done

# 4. LF only, matching the frozen A0 harness; no trailing whitespace.
for f in "$HARNESS" "$DOC" "$CHECKS/parse-check.ps1" "$CHECKS/ps-argmode-scan.py" "$CHECKS/static-gates.sh"; do
  [ -f "$f" ] || continue
  if grep -q $'\r$' "$f"; then fail "lf endings: $f" "CRLF line(s) present"; else pass "lf endings: $f"; fi
  if grep -nq ' $' "$f"; then
    n=$(grep -c ' $' "$f")
    fail "no trailing whitespace: $f" "${n} line(s)"
  else
    pass "no trailing whitespace: $f"
  fi
  if [ -n "$(tail -c 1 "$f")" ]; then fail "final newline: $f" "file does not end with a newline"; else pass "final newline: $f"; fi
done

# 5. PowerShell argument-mode '+' concatenation. This is the defect class that
#    crashed two native runs: in argument mode '+' is a token, not an operator,
#    so a bare concatenation splits into extra positional arguments.
if command -v python3 >/dev/null 2>&1; then
  if python3 "$CHECKS/ps-argmode-scan.py" "$HARNESS" "$CHECKS/parse-check.ps1"; then
    pass "argument-mode '+' scan"
  else
    fail "argument-mode '+' scan" "see the sites listed above"
  fi
  # The scanner must still detect the bug it was written for.
  if python3 "$CHECKS/ps-argmode-scan.py" "$CHECKS/selftest-argmode.ps1" >/dev/null 2>&1; then
    fail "argument-mode scanner self-test" "the fixture is buggy, so the scanner should have exited non-zero"
  else
    pass "argument-mode scanner self-test (buggy fixture is detected)"
  fi
else
  fail "argument-mode '+' scan" "python3 not available"
fi

# 6. A0 frozen evidence is untouched, by git blob identity.
a0_ps1_now="$(git hash-object scripts/native-ui-smoke.ps1 2>/dev/null)"
a0_md_now="$(git hash-object docs/native-ui-smoke.md 2>/dev/null)"
if [ "$a0_ps1_now" = "$A0_PS1_BLOB" ]; then
  pass "A0 frozen blob: scripts/native-ui-smoke.ps1 ($a0_ps1_now)"
else
  fail "A0 frozen blob: scripts/native-ui-smoke.ps1" "got '${a0_ps1_now:-unreadable}', expected $A0_PS1_BLOB"
fi
if [ "$a0_md_now" = "$A0_MD_BLOB" ]; then
  pass "A0 frozen blob: docs/native-ui-smoke.md ($a0_md_now)"
else
  fail "A0 frozen blob: docs/native-ui-smoke.md" "got '${a0_md_now:-unreadable}', expected $A0_MD_BLOB"
fi

# 7. Diff scope: this task is scripts and docs only. No Rust, no TypeScript, no
#    UI product code, no bindings, no dependency manifest may change.
if git rev-parse --verify --quiet "$BASE" >/dev/null; then
  CHANGED="$(git diff --name-only "$BASE" 2>/dev/null)"
  UNTRACKED="$(git ls-files --others --exclude-standard 2>/dev/null)"
  ALL="$(printf '%s\n%s\n' "$CHANGED" "$UNTRACKED" | sed '/^$/d' | sort -u)"
  echo "-- changed vs base --"
  printf '%s\n' "$ALL" | sed 's/^/   /'
  BAD="$(printf '%s\n' "$ALL" | grep -vE '^(scripts/native-ui-b-acceptance\.ps1|docs/native-ui-b-acceptance\.md|scripts/checks/)' || true)"
  if [ -n "$BAD" ]; then
    fail "diff scope" "unexpected path(s): $(printf '%s ' $BAD)"
  else
    pass "diff scope: only the B acceptance harness, its doc and scripts/checks/"
  fi
  FORBID="$(printf '%s\n' "$ALL" | grep -E '(\.rs$|^apps/|^crates/|bindings\.ts$|Cargo\.(toml|lock)$|package\.json$|pnpm-lock\.yaml$)' || true)"
  if [ -n "$FORBID" ]; then
    fail "no product or dependency change" "$(printf '%s ' $FORBID)"
  else
    pass "no product, binding or dependency change"
  fi
else
  fail "diff scope" "base $BASE not resolvable in this clone"
fi

# 8. PowerShell syntax and encoding, through the real parser. PARSE ONLY.
if command -v powershell.exe >/dev/null 2>&1; then
  WINREPO="$(printf '%s' "$REPO" | sed 's#^/mnt/c/#C:\\#; s#/#\\#g')"
  echo "-- powershell parse (no execution of the harness) --"
  if powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${WINREPO}\\scripts\\checks\\parse-check.ps1" -Repo "$WINREPO"; then
    pass "powershell parse-check"
  else
    fail "powershell parse-check" "see the parser output above"
  fi
else
  echo "SKIP powershell parse-check | powershell.exe not on PATH from this shell"
fi

echo
if [ "$FAIL" -gt 0 ]; then
  echo "RESULT: FAIL (${FAIL} gate(s))"
  exit 1
fi
echo "RESULT: PASS (all static gates)"
exit 0
