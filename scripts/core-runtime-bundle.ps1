[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('x64', 'arm64')][string]$Architecture,
    [Parameter(Mandatory)][string]$Directory
)
# Builds the llama.cpp archive that Core embeds: the pinned upstream archive
# with Microsoft's OpenMP library replaced by LLVM's, under the same file name.
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'runtime-archive.psm1') -Force
$config = Join-Path $PSScriptRoot '../core/config'
$manifest = Get-Content -LiteralPath (Join-Path $config 'engine-manifest.v1.json') -Raw | ConvertFrom-Json
$arch = if ($Architecture -eq 'arm64') { 'aarch64' } else { 'x86_64' }
$runtimes = @($manifest.runtimes | Where-Object architecture -eq $arch)
if ($runtimes.Count -ne 1) { throw "Expected exactly one pinned runtime for $Architecture." }
$id = $runtimes[0].id
$archive = $runtimes[0].archive
$sources = (Get-Content -LiteralPath (Join-Path $config 'runtime-sources.v1.json') -Raw | ConvertFrom-Json).$id
$pins = (Get-Content -LiteralPath (Join-Path $config 'packaged-runtimes.v1.json') -Raw | ConvertFrom-Json).$id
$openmp = @($pins | Where-Object name -eq $sources.openmp.replaces)
if ($openmp.Count -ne 1) { throw "Expected exactly one pinned OpenMP library for $Architecture." }
foreach ($pin in @($archive, $sources.archive, $sources.openmp, $openmp[0])) {
    if ($pin.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $pin.sizeBytes -le 0) { throw "Invalid pinned runtime metadata for $Architecture." }
}
foreach ($pin in @($sources.archive, $sources.openmp)) {
    if ($pin.url -notlike 'https://*') { throw "Invalid pinned runtime metadata for $Architecture." }
}
if ($archive.fileName -notmatch '^[a-zA-Z0-9._-]+\.zip$') { throw "Invalid pinned runtime metadata for $Architecture." }

New-Item -ItemType Directory -Force -Path $Directory | Out-Null
$directoryPath = (Resolve-Path -LiteralPath $Directory).Path
$target = Join-Path $directoryPath $archive.fileName
function Test-RuntimeArchive ([string]$Path, [object]$Pin) {
    (Test-Path -LiteralPath $Path -PathType Leaf) -and
        (Get-Item -LiteralPath $Path).Length -eq $Pin.sizeBytes -and
        (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash -eq $Pin.sha256
}
function Save-RuntimeSource ([string]$Path, [object]$Pin) {
    Invoke-WebRequest -Uri $Pin.url -OutFile $Path -TimeoutSec 180 -MaximumRetryCount 2 -RetryIntervalSec 2
    if (-not (Test-RuntimeArchive $Path $Pin)) { throw "Pinned runtime integrity check failed for ${Architecture}: $($Pin.url)" }
}
if (-not (Test-RuntimeArchive $target $archive)) {
    $work = Join-Path $directoryPath ('runtime-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work | Out-Null
    try {
        Save-RuntimeSource "$work/upstream.zip" $sources.archive
        Save-RuntimeSource "$work/openmp.zip" $sources.openmp
        $library = Get-RuntimeEntry -Archive "$work/openmp.zip" -Name $sources.openmp.entry
        if ($library.Sha256 -ne $openmp[0].sha256) { throw "Pinned OpenMP library integrity check failed for $Architecture." }
        Set-RuntimeEntry -Source "$work/upstream.zip" -Destination "$work/bundle.zip" -Name $sources.openmp.replaces -Content $library
        if (-not (Test-RuntimeArchive "$work/bundle.zip" $archive)) { throw "Assembled runtime integrity check failed for $Architecture." }
        Move-Item -LiteralPath "$work/bundle.zip" -Destination $target -Force
    } finally { Remove-Item -LiteralPath $work -Recurse -Force }
}
Assert-RuntimeOpenMp -Archive $target -Sha256 $openmp[0].sha256
[pscustomobject]@{ Path = $target; Sha256 = $archive.sha256 }
