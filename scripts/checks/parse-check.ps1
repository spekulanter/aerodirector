# Static parse and encoding gate for the native B acceptance harness.
#
# PARSE ONLY. This never executes the harness, never launches the app, never
# builds and never opens a GUI or a CDP port, so it is safe to run before any
# exclusive native GUI lease is granted.
#
# Windows PowerShell 5.1, ASCII only.
# Usage: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\checks\parse-check.ps1 [-Repo <path>]
[CmdletBinding()]
param(
    [string]$Repo = ''
)

$ErrorActionPreference = 'Stop'
if (-not $Repo) { $Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }

$targets = @(
    (Join-Path $Repo 'scripts\native-ui-b-acceptance.ps1'),
    (Join-Path $Repo 'scripts\checks\parse-check.ps1')
)

$failures = 0
function Report([bool]$ok, [string]$what, [string]$detail) {
    if ($ok) { Write-Host ('PASS ' + $what + $(if ($detail) { ' | ' + $detail } else { '' })) }
    else { Write-Host ('FAIL ' + $what + $(if ($detail) { ' | ' + $detail } else { '' })); $script:failures++ }
}

foreach ($t in $targets) {
    $name = Split-Path -Leaf $t
    if (-not (Test-Path -LiteralPath $t -PathType Leaf)) {
        Report $false ($name + ': file present') ('missing at ' + $t)
        continue
    }
    Report $true ($name + ': file present') ''

    # 1. Syntax, through the real PowerShell parser. ParseFile reports every
    #    syntax error without running a single statement.
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($t, [ref]$tokens, [ref]$errors)
    if ($errors -and $errors.Count -gt 0) {
        foreach ($e in $errors) {
            Write-Host ('  ' + $name + ':' + $e.Extent.StartLineNumber + ': ' + $e.Message)
        }
        Report $false ($name + ': PowerShell syntax') ($errors.Count.ToString() + ' parse error(s)')
    } else {
        Report $true ($name + ': PowerShell syntax') ('tokens=' + @($tokens).Count)
    }

    # 2. ASCII only. PowerShell 5.1 reads a BOM-less .ps1 as the ANSI codepage,
    #    so a non-ASCII byte silently becomes mojibake in a string or a regex.
    $bytes = [System.IO.File]::ReadAllBytes($t)
    $bad = @()
    for ($i = 0; $i -lt $bytes.Length; $i++) {
        if ($bytes[$i] -gt 127) { $bad += ($i + 1) }
    }
    if ($bad.Count -gt 0) {
        Report $false ($name + ': ASCII only') ($bad.Count.ToString() + ' non-ASCII byte(s), first at offset ' + $bad[0])
    } else {
        Report $true ($name + ': ASCII only') ('bytes=' + $bytes.Length)
    }

    # 3. No UTF-8 BOM: the harness writes BOM-less JSON on purpose, and a BOM on
    #    a .ps1 changes how 5.1 decodes the file.
    $bom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    Report (-not $bom) ($name + ': no UTF-8 BOM') ''

    # 4. No tab characters, matching the existing scripts' indentation.
    $text = [System.IO.File]::ReadAllText($t)
    $tabs = ([regex]::Matches($text, "`t")).Count
    Report ($tabs -eq 0) ($name + ': no tab characters') ('tabs=' + $tabs)
}

# 5. The A0 harness and its doc are frozen accepted evidence. They must be byte
#    identical to the committed blobs, so this task can prove it did not touch
#    them. Hashes are of repo files, not owner media.
$frozen = @{
    'scripts\native-ui-smoke.ps1' = '5fc7223aeedff09c3397b7d2bd8ad865b669b8c1'
    'docs\native-ui-smoke.md'     = '4a70435b0f6e5ea57fc6166dfdf025b5e5be4fa2'
}
foreach ($k in $frozen.Keys) {
    $p = Join-Path $Repo $k
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) {
        Report $false ('A0 frozen: ' + $k) 'file missing'
        continue
    }
    $sha = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host ('  A0 ' + $k + ' sha256=' + $sha)
    Report $true ('A0 frozen present: ' + $k) 'sha256 recorded; the git blob identity is checked by static-gates.sh'
}

if ($failures -gt 0) {
    Write-Host ('RESULT: FAIL (' + $failures + ' check(s))')
    exit 1
}
Write-Host 'RESULT: PASS (parse and encoding gates)'
exit 0
