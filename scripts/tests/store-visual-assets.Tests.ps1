$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '..\store-package.psm1') -Force
$root = Join-Path ([IO.Path]::GetTempPath()) ('meowcal-store-visual-assets-' + [guid]::NewGuid().ToString('N'))
$layout = Join-Path $root 'layout'
New-Item -ItemType Directory -Path $layout | Out-Null
try {
    $architecture = if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { 'arm64' } else { 'x64' }
    $makeAppx = Get-StoreMakeAppx
    $manifest = New-StoreManifest 'MeowcalSub.IconFixture' 'CN=Local Validation' 'Local Validation' '1.2.3.0' $architecture
    [IO.File]::WriteAllText((Join-Path $layout 'AppxManifest.xml'), $manifest)
    Copy-Item -LiteralPath (Get-Process -Id $PID).Path -Destination (Join-Path $layout 'meowcal-sub.exe')
    Initialize-StoreVisualAssets -Layout $layout -MakeAppx $makeAppx
    $package = Join-Path $root 'icon-fixture.msix'
    & $makeAppx pack /d $layout /p $package /o | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The unsigned Store icon fixture did not package.' }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try {
        if (-not $archive.GetEntry('resources.pri')) { throw 'Store package resource index missing.' }
        foreach ($size in @(16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256)) {
            foreach ($suffix in @('', '_altform-unplated', '_altform-lightunplated')) {
                $name = "Assets/Square44x44Logo.targetsize-$size$suffix.png"
                $entry = $archive.GetEntry($name)
                if (-not $entry) { throw "Missing Store icon: $name" }
                $stream = $entry.Open()
                $buffer = [IO.MemoryStream]::new()
                try {
                    $stream.CopyTo($buffer)
                    $buffer.Position = 0
                    $icon = [Drawing.Bitmap]::new($buffer)
                    try {
                        if ($icon.Width -ne $size -or $icon.Height -ne $size -or
                            $icon.GetPixel(0, 0).A -ne 0 -or
                            $icon.GetPixel([int]($size / 2), [int]($size / 2)).A -lt 240) {
                            throw "Store icon dimensions or transparency are incorrect: $name"
                        }
                    } finally { $icon.Dispose() }
                } finally {
                    $buffer.Dispose()
                    $stream.Dispose()
                }
            }
        }
    } finally { $archive.Dispose() }
} finally {
    $resolved = (Resolve-Path -LiteralPath $root).Path
    if ($resolved -eq $root -and (Split-Path -Leaf $resolved) -match '^meowcal-store-visual-assets-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
Write-Host 'Store MSIX icon contract passed for all 42 target-size images.'
