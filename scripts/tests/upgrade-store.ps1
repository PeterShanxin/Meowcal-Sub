# The only changed manifest fields are the two parts of the disposable identity.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/upgrade-contract.ps1"
Assert-UpgradeHost
if ($env:UPGRADE_CHANNEL -ne 'store') { throw 'Expected a Store package pair.' }
Import-Module "$PSScriptRoot/../store-package.psm1" -Force
$root = Join-Path $env:RUNNER_TEMP 'upgrade493'
$makeAppx = Get-StoreMakeAppx
foreach ($stage in 'old','new') {
    $layout = Join-Path $root $stage
    & $makeAppx unpack /p "$root/$stage.msix" /d $layout | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot unpack MSIX.' }
    $manifestPath = Join-Path $layout 'AppxManifest.xml'
    [xml]$manifest = Get-Content -LiteralPath $manifestPath -Raw
    $id = $manifest.Package.Identity
    if ($id.ProcessorArchitecture -ne $env:UPGRADE_ARCH) { throw 'Unexpected MSIX architecture.' }
    if ($stage -eq 'old') {
        if ($id.Version -ne '1.0.11.0') { throw 'Unexpected old package version.' }
        $name = $id.Name
        $publisher = $id.Publisher
        $destination = 'initial.msix'
    } else {
        if ($id.Name -ne $name -or $id.Publisher -ne $publisher -or
            [version]$id.Version -le [version]'1.0.11.0') {
            throw 'Expected the same Store identity and an increasing version.'
        }
        $destination = 'upgrade.msix'
    }
    $id.Name = 'MeowcalSub.StoreCITest'
    $id.Publisher = 'CN=Meowcal Sub CI Validation'
    $manifest.Save($manifestPath)
    & $makeAppx pack /d $layout /p "$root/$destination" | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot repack test MSIX.' }
}
& "$PSScriptRoot/sign-store-fixtures.ps1" -OutputDirectory $root -Architecture $env:UPGRADE_ARCH
