[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('x64', 'arm64')][string]$Architecture,
    [Parameter(Mandatory)][string]$Directory
)
$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../core/config/engine-manifest.v1.json') -Raw | ConvertFrom-Json
$arch = if ($Architecture -eq 'arm64') { 'aarch64' } else { 'x86_64' }
$runtimes = @($manifest.runtimes | Where-Object architecture -eq $arch)
if ($runtimes.Count -ne 1) { throw "Expected exactly one pinned runtime for $Architecture." }
$archive = $runtimes[0].archive
if ($archive.fileName -notmatch '^[a-zA-Z0-9._-]+\.zip$' -or $archive.url -notlike 'https://*' -or
    $archive.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $archive.sizeBytes -le 0) {
    throw "Invalid pinned runtime metadata for $Architecture."
}
New-Item -ItemType Directory -Force -Path $Directory | Out-Null
$directoryPath = (Resolve-Path -LiteralPath $Directory).Path
$target = Join-Path $directoryPath $archive.fileName
function Test-RuntimeArchive ([string]$Path) {
    (Test-Path -LiteralPath $Path -PathType Leaf) -and
        (Get-Item -LiteralPath $Path).Length -eq $archive.sizeBytes -and
        (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash -eq $archive.sha256
}
if (-not (Test-RuntimeArchive $target)) {
    $candidate = Join-Path $directoryPath ("runtime-" + [guid]::NewGuid().ToString('N') + '.part')
    try {
        Invoke-WebRequest -Uri $archive.url -OutFile $candidate -TimeoutSec 180 -MaximumRetryCount 2 -RetryIntervalSec 2
        if (-not (Test-RuntimeArchive $candidate)) { throw "Pinned runtime integrity check failed for $Architecture." }
        Move-Item -LiteralPath $candidate -Destination $target -Force
    } finally {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { Remove-Item -LiteralPath $candidate }
    }
}
[pscustomobject]@{ Path = $target; Sha256 = $archive.sha256 }
