#!/usr/bin/env python3
"""Detect PowerShell argument-mode '+' concatenation.

In PowerShell, '+' is an operator only in EXPRESSION mode. A command's bare
arguments are in ARGUMENT mode, where '+' is just another token, so

    DomWait 'a' + $i + 'b' 12

passes FIVE arguments ('a', +, $i, +, 'b') and then 12 lands on the wrong
parameter -- or, when a parameter is typed [int], raises
"Cannot convert value \"+\" to type System.Int32".

This is the exact defect class behind two native run aborts. The scan is pure
text (no PowerShell process is launched), so it is safe to run before any lease.
"""
import re
import sys

KEYWORDS = {
    'if', 'elseif', 'else', 'while', 'for', 'foreach', 'do', 'switch', 'try',
    'catch', 'finally', 'return', 'param', 'function', 'filter', 'workflow',
    'begin', 'process', 'end', 'in', 'continue', 'break', 'throw', 'trap',
    'data', 'class', 'enum', 'using', 'exit',
}
# Built-ins whose first argument is an expression, not a command name.
EXPR_LEADERS = {'return', 'throw', 'exit', 'write-output'}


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
    """Yield tokens with string bodies masked out (length preserved)."""
    toks = []
    i, n, line = 0, len(src), 1
    while i < n:
        c = src[i]
        if c == '\n':
            line += 1
            i += 1
            toks.append(Tok('nl', '\n', line - 1, i))
            continue
        if c in ' \t\r':
            i += 1
            continue
        # comment
        if c == '#':
            j = src.find('\n', i)
            j = n if j < 0 else j
            i = j
            continue
        # block comment
        if src.startswith('<#', i):
            j = src.find('#>', i)
            j = n if j < 0 else j + 2
            line += src.count('\n', i, j)
            i = j
            continue
        # here-string
        if src.startswith("@'", i) or src.startswith('@"', i):
            q = src[i + 1]
            term = '\n' + q + '@'
            j = src.find(term, i)
            j = n if j < 0 else j + len(term)
            line += src.count('\n', i, j)
            toks.append(Tok('str', src[i:j], line, i))
            i = j
            continue
        # single-quoted string ('' escapes)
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
            toks.append(Tok('str', src[i:j], line, i))
            i = j
            continue
        # double-quoted string (backtick escapes, nested $())
        if c == '"':
            j = i + 1
            while j < n:
                if src[j] == '`':
                    j += 2
                    continue
                if src[j] == '"':
                    j += 1
                    break
                if src[j] == '\n':
                    line += 1
                j += 1
            toks.append(Tok('str', src[i:j], line, i))
            i = j
            continue
        # backtick escape outside a string
        if c == '`':
            i += 2
            continue
        if c in '(){}[],;|=':
            toks.append(Tok(c, c, line, i))
            i += 1
            continue
        if c in '+':
            # '++' / '+=' are different beasts
            if src.startswith('+=', i):
                toks.append(Tok('op', '+=', line, i)); i += 2; continue
            toks.append(Tok('op', '+', line, i))
            i += 1
            continue
        if c == '$':
            m = re.match(r'\$(?:script:|global:|local:|using:)?[\w]+(?::[\w]+)?', src[i:])
            j = i + (m.end() if m else 1)
            toks.append(Tok('var', src[i:j], line, i))
            i = j
            continue
        m = re.match(r'[A-Za-z_][\w.\-]*', src[i:])
        if m:
            toks.append(Tok('word', m.group(0), line, i))
            i += m.end()
            continue
        m = re.match(r'-[A-Za-z][\w]*', src[i:])
        if m:
            toks.append(Tok('word', m.group(0), line, i))
            i += m.end()
            continue
        m = re.match(r'[^\s\'"(){}[],;|=+$A-Za-z_-]+', src[i:])
        toks.append(Tok('op', m.group(0) if m else c, line, i))
        i += (m.end() if m else 1)
    return toks


def scan(src):
    """Return [(line, snippet)] for every '+' seen in ARGUMENT mode."""
    toks = [t for t in tokenize(src) if t.kind != 'nl' or True]
    findings = []
    # mode stack: 'stmt' (statement start), 'expr', 'arg'
    stack = ['stmt']
    idx = 0
    pending_cmd = False
    while idx < len(toks):
        t = toks[idx]
        mode = stack[-1]

        if t.kind == 'nl':
            # A newline ends the statement unless the line ends in a
            # continuation (open paren/brace/bracket, comma, backtick, operator).
            if mode == 'arg':
                stack.pop()
            elif mode == 'stmt':
                pass
            # 'expr' persists across newlines (open paren) -- handled by () below
            if mode != 'expr':
                if stack and stack[-1] != 'stmt':
                    stack[-1] = 'stmt'
                elif not stack:
                    stack = ['stmt']
                else:
                    stack[-1] = 'stmt'
            idx += 1
            continue

        if t.kind == '(':
            stack.append('expr')
            idx += 1
            continue
        if t.kind == ')':
            if len(stack) > 1:
                stack.pop()
            idx += 1
            continue
        if t.kind in '{[':
            stack.append('stmt' if t.kind == '{' else 'expr')
            idx += 1
            continue
        if t.kind in '}]':
            if len(stack) > 1:
                stack.pop()
            idx += 1
            continue
        if t.kind in (';', ','):
            if t.kind == ';':
                while len(stack) > 1 and stack[-1] in ('arg', 'stmt'):
                    stack.pop()
                if stack:
                    stack[-1] = 'stmt'
            idx += 1
            continue

        prev = toks[idx - 1] if idx > 0 else None
        is_member = prev is not None and prev.kind == 'op' and prev.text in ('.', '::')

        if mode == 'stmt':
            if t.kind == '=':
                stack[-1] = 'expr'
            elif t.kind == 'word':
                lw = t.text.lower()
                nxt = toks[idx + 1] if idx + 1 < len(toks) else None
                if nxt is not None and nxt.kind == 'op' and nxt.text == '=':
                    stack[-1] = 'expr'      # assignment
                elif lw in KEYWORDS or lw in EXPR_LEADERS:
                    stack[-1] = 'expr'      # keyword leads an expression
                elif t.text.startswith('-'):
                    pass                    # -Parameter / -eq operator token
                else:
                    stack[-1] = 'arg'       # bare word => command invocation
            elif t.kind in ('var', 'str', 'op'):
                stack[-1] = 'expr'
            idx += 1
            continue

        if mode == 'expr':
            # A command name may appear inside an expression -- e.g.
            # `return (DomWait 'x' 12)` or `$k = DomWait 'x' 12`. Its arguments
            # are still in ARGUMENT mode, which is where the defect lives.
            if t.kind == 'word' and not t.text.startswith('-') \
                    and t.text.lower() not in KEYWORDS \
                    and t.text.lower() not in EXPR_LEADERS and not is_member:
                nxt = toks[idx + 1] if idx + 1 < len(toks) else None
                if nxt is None or not (nxt.kind == 'op' and nxt.text == '='):
                    stack[-1] = 'arg'
            idx += 1
            continue

        if mode == 'arg':
            if t.kind == 'op' and t.text == '+':
                ln = src.split('\n')[t.line - 1].strip()
                findings.append((t.line, ln))
            idx += 1
            continue

        idx += 1
    return findings


def main():
    paths = sys.argv[1:]
    if not paths:
        print('usage: ps-argmode-scan.py <file.ps1> [...]', file=sys.stderr)
        return 2
    bad = 0
    for p in paths:
        src = open(p, encoding='utf-8', errors='replace').read()
        f = scan(src)
        seen = set()
        for line, snippet in f:
            if line in seen:
                continue
            seen.add(line)
            bad += 1
            print(f'{p}:{line}: ARGUMENT-MODE "+" (splits into extra args)')
            print(f'    {snippet[:200]}')
    if bad:
        print(f'\nFAIL: {bad} argument-mode "+" concatenation site(s)')
        return 1
    print('PASS: no argument-mode "+" concatenation found')
    return 0


if __name__ == '__main__':
    sys.exit(main())
