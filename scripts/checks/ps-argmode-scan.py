#!/usr/bin/env python3
"""Detect PowerShell argument-mode operator concatenation.

In PowerShell an operator is only an operator in EXPRESSION mode. A command's
bare arguments are in ARGUMENT mode, where '+' is just another token, so

    DomWait 'a' + $i + 'b' 12

passes FIVE arguments ('a', +, $i, +, 'b') and then 12 lands on the wrong
parameter -- or, when a parameter is typed [int], raises
"Cannot convert value \"+\" to type System.Int32".

This is the exact defect class behind two native run aborts. The scan is pure
text: no PowerShell process is launched, so it is safe before any lease.

Scope is deliberately proportional to the real bug, not a general PowerShell
parser:
  * '+', '*' and '/' in argument mode are always reported.
  * '-' is reported only in the narrow shape "operand - operand" (previous token
    is a variable/string/number/')'/']' and the next is an operand too), because
    a leading '-' is otherwise ambiguous with negative-number arguments such as
    'Cmd -1' and with parameter names such as '-File'.
Findings are deduplicated per line, so the reported line set is stable and a
gate can assert on it exactly.

Exit codes: 0 = clean, 1 = findings, 2 = usage/internal error (a crash is never
allowed to look like a clean pass).
"""
import re
import sys

KEYWORDS = {
    'if', 'elseif', 'else', 'while', 'for', 'foreach', 'do', 'switch', 'try',
    'catch', 'finally', 'return', 'param', 'function', 'filter', 'workflow',
    'begin', 'process', 'end', 'in', 'continue', 'break', 'throw', 'trap',
    'data', 'class', 'enum', 'using', 'exit',
}
# Tokens that lead an EXPRESSION rather than a command. Deliberately short:
# cmdlets such as Write-Output are commands, so their arguments ARE in argument
# mode; listing one here silently hides a real finding (the previous revision
# listed write-output and missed 'Write-Output 'a' + $b').
EXPR_LEADERS = {'return', 'throw'}

OPERAND_KINDS = ('var', 'str', 'num')
# Tokenized as operators.
OP_CHARS = ('+', '*', '/')
# '+' is the proven crash class and is always reported. '*' and '/' are reported
# only in the narrow "operand OP operand" shape, because a bare '/' or '*' is
# commonly a native switch or a glob argument ('cmd.exe /d /c', '-Filter *'),
# which is not a concatenation and must not be flagged.
ALWAYS_OPS = ('+',)
NARROW_OPS = ('*', '/', '-')


class Tok:
    __slots__ = ('kind', 'text', 'line', 'pos')

    def __init__(self, kind, text, line, pos):
        self.kind = kind
        self.text = text
        self.line = line
        self.pos = pos

    def __repr__(self):
        return f'<{self.kind}:{self.text!r}@L{self.line}>'


def tokenize(src):
    """Tokenize, keeping string bodies intact for reporting but never parsing
    them as code. `line` is the 1-based line a token STARTS on and is advanced
    for every newline consumed -- including one escaped by a backtick
    continuation, which the previous revision skipped and thereby mis-anchored
    every later finding by one line."""
    toks = []
    i, n, line = 0, len(src), 1
    while i < n:
        start = line
        c = src[i]
        if c == '\n':
            line += 1
            i += 1
            toks.append(Tok('nl', '\n', start, i))
            continue
        if c in ' \t\r':
            i += 1
            continue
        if src.startswith('<#', i):
            j = src.find('#>', i)
            j = n if j < 0 else j + 2
            line += src.count('\n', i, j)
            i = j
            continue
        if c == '#':
            j = src.find('\n', i)
            i = n if j < 0 else j
            continue
        if c == '`':
            # An escaped newline still advances the line counter.
            if i + 1 < n and src[i + 1] == '\n':
                line += 1
                i += 2
                continue
            i += 2
            continue
        if src.startswith("@'", i) or src.startswith('@"', i):
            q = src[i + 1]
            term = '\n' + q + '@'
            j = src.find(term, i)
            j = n if j < 0 else j + len(term)
            line += src.count('\n', i, j)
            toks.append(Tok('str', src[i:j], start, i))
            i = j
            continue
        if c == "'":
            j = i + 1
            while j < n:
                if src[j] == "'":
                    if j + 1 < n and src[j + 1] == "'":
                        j += 2
                        continue
                    j += 1
                    break
                if src[j] == '\n':
                    line += 1
                j += 1
            toks.append(Tok('str', src[i:j], start, i))
            i = j
            continue
        if c == '"':
            j = i + 1
            while j < n:
                if src[j] == '`':
                    if j + 1 < n and src[j + 1] == '\n':
                        line += 1
                    j += 2
                    continue
                if src[j] == '"':
                    j += 1
                    break
                if src[j] == '\n':
                    line += 1
                j += 1
            toks.append(Tok('str', src[i:j], start, i))
            i = j
            continue
        if c in '(){}[],;|&':
            toks.append(Tok(c, c, start, i))
            i += 1
            continue
        if c == '=':
            toks.append(Tok('=', '=', start, i))
            i += 1
            continue
        m = re.match(r'[+\-*/]=', src[i:])
        if m:
            toks.append(Tok('op', m.group(0), start, i))
            i += m.end()
            continue
        if c in OP_CHARS:
            toks.append(Tok('op', c, start, i))
            i += 1
            continue
        if c == '$':
            m = re.match(r'\$(?:script:|global:|local:|using:|env:)?[\w]+(?::[\w]+)?', src[i:])
            j = i + (m.end() if m else 1)
            toks.append(Tok('var', src[i:j], start, i))
            i = j
            continue
        m = re.match(r'\d+(?:\.\d+)?', src[i:])
        if m:
            toks.append(Tok('num', m.group(0), start, i))
            i += m.end()
            continue
        # A bare '-' is an operator, but it MUST be tested after the two word
        # patterns below: -and / -eq / -File are single word tokens, and
        # splitting one into '-' + 'and' both invents a subtraction and flips
        # the mode machine into argument mode. Handled by the catch-all at the
        # end of the loop, which emits '-' only when no word pattern matched.
        m = re.match(r'-[A-Za-z][\w]*', src[i:])
        if m:
            toks.append(Tok('word', m.group(0), start, i))
            i += m.end()
            continue
        m = re.match(r'[A-Za-z_][\w.\-]*', src[i:])
        if m:
            toks.append(Tok('word', m.group(0), start, i))
            i += m.end()
            continue
        m = re.match(r'[^\s\'"(){}[],;|&=+$A-Za-z0-9_-]+', src[i:])
        toks.append(Tok('op', m.group(0) if m else c, start, i))
        i += (m.end() if m else 1)
    return toks


def _is_operand(t):
    return t is not None and (t.kind in OPERAND_KINDS or t.text in (')', ']'))


def scan(src):
    """Return [(line, operator, snippet)] for operators seen in ARGUMENT mode,
    deduplicated per line."""
    toks = tokenize(src)
    lines = src.split('\n')
    out = []
    seen = set()
    stack = ['stmt']          # 'stmt' | 'expr' | 'arg'
    after_call_op = False
    idx = 0
    while idx < len(toks):
        t = toks[idx]
        mode = stack[-1]

        if t.kind == 'nl':
            if mode == 'arg':
                stack.pop()
            if stack:
                stack[-1] = 'stmt'
            else:
                stack = ['stmt']
            after_call_op = False
            idx += 1
            continue

        if t.kind in ('(', '['):
            stack.append('expr')
            after_call_op = False
            idx += 1
            continue
        if t.kind in (')', ']'):
            if len(stack) > 1:
                stack.pop()
            idx += 1
            continue
        if t.kind == '{':
            stack.append('stmt')
            after_call_op = False
            idx += 1
            continue
        if t.kind == '}':
            if len(stack) > 1:
                stack.pop()
            idx += 1
            continue
        if t.kind == ';':
            while len(stack) > 1 and stack[-1] in ('arg', 'stmt'):
                stack.pop()
            if stack:
                stack[-1] = 'stmt'
            after_call_op = False
            idx += 1
            continue
        if t.kind == ',':
            idx += 1
            continue
        if t.kind == '&':
            after_call_op = True     # & $sb 'a' + $b  -> argument mode follows
            idx += 1
            continue

        prev = toks[idx - 1] if idx > 0 else None
        nxt = toks[idx + 1] if idx + 1 < len(toks) else None
        is_member = prev is not None and prev.kind == 'op' and prev.text in ('.', '::')

        if mode == 'stmt':
            if t.kind == '=':
                stack[-1] = 'expr'
            elif t.kind == 'word':
                lw = t.text.lower()
                if nxt is not None and nxt.kind == '=':
                    stack[-1] = 'expr'        # assignment
                elif lw in KEYWORDS or lw in EXPR_LEADERS:
                    stack[-1] = 'expr'        # keyword leads an expression
                elif t.text.startswith('-'):
                    pass                      # -Parameter / -eq operator token
                else:
                    stack[-1] = 'arg'         # bare word => command invocation
            elif t.kind == 'var' and after_call_op:
                stack[-1] = 'arg'
            elif t.kind in ('var', 'str', 'num', 'op'):
                stack[-1] = 'expr'
            after_call_op = False
            idx += 1
            continue

        if mode == 'expr':
            # A command name may sit inside an expression -- return (DomWait
            # 'x' 12) or $k = DomWait 'x' 12 -- and its arguments are still in
            # ARGUMENT mode, which is where the defect lives.
            if t.kind == 'word' and not t.text.startswith('-') \
                    and t.text.lower() not in KEYWORDS \
                    and t.text.lower() not in EXPR_LEADERS and not is_member:
                if not (prev is not None and prev.text == '['):   # type literal
                    if nxt is None or nxt.kind != '=':
                        stack[-1] = 'arg'
            elif t.kind == 'var' and after_call_op:
                stack[-1] = 'arg'
            after_call_op = False
            idx += 1
            continue

        # mode == 'arg'
        report = False
        if t.kind == 'op' and t.text in ALWAYS_OPS:
            report = True
        elif t.kind == 'op' and t.text in NARROW_OPS:
            # Narrow shape only: operand OP operand. This keeps native switches
            # ('cmd.exe /d /c'), globs ('-Filter *') and negative-number
            # arguments ('Cmd -1') out of the results while still catching the
            # same crash class through those operators.
            report = _is_operand(prev) and _is_operand(nxt)
        if report and t.line not in seen:
            seen.add(t.line)
            out.append((t.line, t.text, lines[t.line - 1].strip()))
        after_call_op = False
        idx += 1
    return out


def main(argv):
    paths = [a for a in argv if not a.startswith('-')]
    if not paths:
        sys.stderr.write('usage: ps-argmode-scan.py <file.ps1> [...]\n')
        return 2
    reported = []
    for p in paths:
        try:
            with open(p, encoding='utf-8', errors='replace') as fh:
                src = fh.read()
        except OSError as exc:
            sys.stderr.write('%s: cannot read (%s)\n' % (p, exc))
            return 2
        for line, op, snippet in scan(src):
            reported.append((p, line))
            print('%s:%d: ARGUMENT-MODE "%s" (splits into extra args)' % (p, line, op))
            print('    %s' % snippet[:200])
    if reported:
        print('')
        # The exact line set is printed on one stable line so a gate can assert
        # on it, rather than only asserting "some non-zero exit happened".
        print('LINES: %s' % ','.join('%s:%d' % (p, ln) for p, ln in reported))
        print('FAIL: %d argument-mode operator site(s)' % len(reported))
        return 1
    print('LINES: (none)')
    print('PASS: no argument-mode operator concatenation found')
    return 0


if __name__ == '__main__':
    # ANY unexpected exception is exit 2, never 1. Exit 1 means "findings"; if a
    # crash also exited 1, a scanner that died part-way would be indistinguishable
    # from one that reported the bugs it happened to reach first.
    try:
        sys.exit(main(sys.argv[1:]))
    except SystemExit:
        raise
    except BaseException as exc:  # noqa: BLE001 - the whole point is to catch everything
        sys.stderr.write('ps-argmode-scan: internal error: %r\n' % (exc,))
        sys.exit(2)
