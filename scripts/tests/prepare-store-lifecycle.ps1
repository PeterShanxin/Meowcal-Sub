[CmdletBinding()]
param([Parameter(Mandatory)][string]$PackageDirectory, [Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Test signing is restricted to disposable GitHub-hosted runners.'
}
if (Test-Path $OutputDirectory) { throw 'Fixture directory must be new.' }
New-Item -ItemType Directory $OutputDirectory | Out-Null
Import-Module (Join-Path $PSScriptRoot '../store-package.psm1') -Force
$makeAppx = Get-StoreMakeAppx
$layout = Join-Path $OutputDirectory 'upgrade-layout'
Copy-Item (Join-Path $PackageDirectory 'layout') $layout -Recurse
$manifestPath = Join-Path $layout 'AppxManifest.xml'
[xml]$manifest = Get-Content $manifestPath
if ($manifest.Package.Identity.Name -ne 'MeowcalSub.StoreCITest' -or
    $manifest.Package.Identity.Publisher -ne 'CN=Meowcal Sub CI Validation') { throw 'Unexpected test identity.' }
$architecture = $manifest.Package.Identity.ProcessorArchitecture
Copy-Item (Join-Path $PackageDirectory "MeowcalSub-1.0.0.0-$architecture-Release.msix") "$OutputDirectory/initial.msix"
$manifest.Package.Identity.Version = '1.0.1.0'
$manifest.Save($manifestPath)
& $makeAppx pack /d $layout /p "$OutputDirectory/upgrade.msix" /o
if ($LASTEXITCODE) { throw 'Upgrade packaging failed.' }
& "$PSScriptRoot/sign-store-fixtures.ps1" -OutputDirectory $OutputDirectory -Architecture $architecture
