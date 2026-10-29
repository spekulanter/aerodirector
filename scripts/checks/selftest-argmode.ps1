# Deliberately BUGGY fixture for scripts/checks/scanner-selftest.py.
#
# This file must never be executed by PowerShell and must never be "fixed": the
# static gate asserts the scanner reports a NON-ZERO exit against it. If the
# scanner ever passes here, the scanner is broken, not the fixture.
#
# Every code line carries a marker the self-test reads:
#   # BUG  -> the scanner MUST report this exact line
#   # OK   -> the scanner MUST NOT report this line
# The expected line set is therefore derived from this file, never hard-coded in
# the gate, so the assertion cannot drift into agreeing with whatever the
# scanner happens to emit.
#
# The bug class: in PowerShell ARGUMENT mode an operator is an ordinary token,
# so a bare concatenation splits into extra positional arguments. A typed [int]
# parameter then receives the literal "+", and a message parameter is silently
# truncated into $args.

function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 400) { return $true }
function Assert($cond, $name) { return [bool]$cond }
function Select-Clip([int]$index) { return $true }
$index = 0
$kind = 'open'
$n = 3
$sb = { param($a) $a }
$it = [pscustomobject]@{ Length = 4 }

# --- must be reported -------------------------------------------------------

return (DomWait '(()=>{return !!cs[' + $index + ']})()' 12) # BUG
return (Assert $true 'native file dialog closed (' + $kind + ')') # BUG
Write-Output 'value=' + $index # BUG
DomWait 'a' + $index # BUG
[void](Assert $true 'm ' + $kind) # BUG
$v = DomWait 'a' + $index # BUG
& $sb 'a' + $index # BUG
DomWait ($index * 2) $index # OK
Write-Output ($n * 2) # OK
Select-Clip $n - 1 # BUG
Select-Clip ($n * $index) # OK
DomWait 'x' `
    + $index # BUG

# --- KNOWN FALSE POSITIVES (disclosed, tracked, deliberately NOT fixed) ------
# The scanner's real defect is broader than originally disclosed: it mis-flags a
# '+' that FOLLOWS a [Type]::Member(...) operand, in ANY expression context -
# including the fully parenthesised form this fixture recommends as correct.
# These lines are asserted to BE reported, so the defect cannot silently widen or
# disappear without the self-test noticing.

$a1 = [Guid]::NewGuid().ToString('N') + 'b' # KNOWN-FP
$a2 = 'a' + [Math]::Max(1, 2) + 'b' # KNOWN-FP
Say ('a' + [Guid]::NewGuid().ToString('N') + 'b') # KNOWN-FP

# --- must NOT be reported ---------------------------------------------------

Say ('app exited during ' + $kind + ' (code=' + $index + ')') # OK
$js = '(()=>{const el=' + $kind + ';})()' # OK
[void](Assert $true ('native file dialog closed (' + $kind + ')')) # OK
$h = @{ k = 'a' + $kind } # OK
$o = [pscustomobject]@{ a = $index + 1 } # OK
$sum = $it.Length + 1 # OK
if ($index -eq 0) { Say ('x' + $kind) } # OK
DomWait 'plain string' 12 # OK
Get-Process -Name x -ErrorAction SilentlyContinue # OK
DomWait -1 12 # OK
$total = $n * 2 # OK
$half = $n / 2 # OK
