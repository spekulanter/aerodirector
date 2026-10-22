# Pure provenance computation for native-ui-smoke.ps1.
# Dot-source this file to get Get-ExeProvenance. No side effects, no
# dependency on script-level state, no UIA/CDP. Windows PowerShell 5.1.

function Get-ExeProvenance {
    # Compute exe SHA-256, byte size, provenance kind, and source revision.
    # Pure: takes only its inputs, returns a hashtable, touches nothing else.
    #
    # Parameters:
    #   ExePath        - path to the exe file (must exist; hashed and measured)
    #   IsBuilt        - $true when this run built the exe (provenance =
    #                    'built-by-this-run' and source_revision = RepoHead);
    #                    $false for a caller-supplied exe (provenance =
    #                    'supplied')
    #   SourceRevision - caller-supplied revision string for a supplied exe;
    #                    when empty the source_revision is $null (PS 5.1
    #                    ConvertTo-Json drops the key from run-summary.json)
    #   RepoHead       - repo HEAD commit for a built exe; ignored when IsBuilt
    #                    is $false
    #
    # Returns a hashtable with keys: exe_sha256, exe_size_bytes,
    # exe_provenance, source_revision.
    param(
        [Parameter(Mandatory=$true)]
        [string]$ExePath,
        [bool]$IsBuilt = $false,
        [string]$SourceRevision = '',
        [string]$RepoHead = ''
    )
    $hash = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $size = (Get-Item -LiteralPath $ExePath).Length
    if ($IsBuilt) {
        if (-not $RepoHead -or $RepoHead.Trim().Length -eq 0 -or $RepoHead -eq 'unknown') {
            throw 'Get-ExeProvenance: built exe requires a resolvable repo head (not empty, whitespace, or unknown)'
        }
        $provenance = 'built-by-this-run'
        $revision = $RepoHead
    } else {
        $provenance = 'supplied'
        if ($SourceRevision) {
            $revision = $SourceRevision
        } else {
            $revision = $null
        }
    }
    return @{
        exe_sha256 = $hash
        exe_size_bytes = $size
        exe_provenance = $provenance
        source_revision = $revision
    }
}
