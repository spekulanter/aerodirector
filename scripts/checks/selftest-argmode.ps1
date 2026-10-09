# Deliberately BUGGY fixture for scripts/checks/ps-argmode-scan.py.
#
# This file must never be executed and must never be "fixed": the static gate
# asserts that the scanner reports a NON-ZERO exit against it. If the scanner
# ever passes on this file, the scanner is broken, not the fixture.
#
# Both bugs below are the real defect class that crashed two native runs of the
# B acceptance harness: in PowerShell argument mode '+' is an ordinary token, so
# a bare concatenation splits into extra positional arguments.

function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 400) { return $true }
function Assert($cond, $name) { return [bool]$cond }
$index = 0
$kind = 'open'

# BUG 1 -- mirrors the Select-Clip defect that aborted run 3 at G5 with
# "Cannot convert value "+" to type System.Int32" on parameter 'timeoutSec'.
return (DomWait '(()=>{return !!cs[' + $index + ']})()' 12)

# BUG 2 -- mirrors the Pick-File defect that truncated run 3's ledger message to
# "PASS: native file dialog closed (" six times, losing which dialog had closed.
return (Assert $true 'native file dialog closed (' + $kind + ')')

# The three forms below are CORRECT and must not be reported.
Say ('app exited during ' + $kind + ' (code=' + $index + ')')
$js = '(()=>{const el=' + $kind + ';})()'
[void](Assert $true ('native file dialog closed (' + $kind + ')'))
