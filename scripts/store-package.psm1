Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-StoreIdentity {
    param([string]$Name, [string]$Publisher, [string]$PublisherDisplayName, [string]$Version)
    if ($Name -notmatch '^[A-Za-z0-9.-]{3,50}$') { throw 'Package identity name must contain 3-50 letters, digits, dots or hyphens.' }
    if ([string]::IsNullOrWhiteSpace($PublisherDisplayName)) { throw 'PublisherDisplayName is required.' }
    if ($Publisher -notmatch '^CN=') { throw 'Publisher must be the complete CN= identity from Partner Center.' }
    try { $null = [Security.Cryptography.X509Certificates.X500DistinguishedName]::new($Publisher) }
    catch { throw 'Publisher is not a valid X.500 distinguished name.' }
    if ($Version -notmatch '^[1-9][0-9]*\.[0-9]+\.[0-9]+\.0$') {
        throw 'PackageVersion must be major.minor.build.0 with a nonzero major; Store owns the fourth component.'
    }
    foreach ($part in $Version.Split('.')) {
        $number = 0
        if (-not [int]::TryParse($part, [ref]$number) -or $number -gt 65535) {
            throw 'Each package version component must be between 0 and 65535.'
        }
    }
}

function Assert-StorePeArchitecture {
    param([string]$Path, [ValidateSet('x64', 'arm64')][string]$Architecture)
    $stream = [IO.File]::OpenRead($Path)
    try {
        $reader = [IO.BinaryReader]::new($stream)
        if ($stream.Length -lt 64 -or $reader.ReadUInt16() -ne 0x5a4d) { throw "Not a PE executable: $Path" }
        $stream.Position = 0x3c
        $offset = $reader.ReadUInt32()
        if ($offset -gt $stream.Length - 6) { throw "Invalid PE header: $Path" }
        $stream.Position = $offset
        if ($reader.ReadUInt32() -ne 0x4550) { throw "Invalid PE signature: $Path" }
        $expected = if ($Architecture -eq 'arm64') { 0xaa64 } else { 0x8664 }
        if ($reader.ReadUInt16() -ne $expected) { throw "PE architecture does not match ${Architecture}: $Path" }
    } finally { $stream.Dispose() }
}

function New-StoreManifest {
    param(
        [string]$Name, [string]$Publisher, [string]$PublisherDisplayName, [string]$Version,
        [ValidateSet('x64', 'arm64')][string]$Architecture,
        [string]$DisplayName = 'Meowcal Sub'
    )
    Assert-StoreIdentity $Name $Publisher $PublisherDisplayName $Version
    $publisherXml = [Security.SecurityElement]::Escape($Publisher)
    $publisherDisplayXml = [Security.SecurityElement]::Escape($PublisherDisplayName)
    $displayXml = [Security.SecurityElement]::Escape($DisplayName)
    return @"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap uap10 rescap">
 <Identity Name="$Name" Publisher="$publisherXml" Version="$Version" ProcessorArchitecture="$Architecture" />
 <Properties>
  <DisplayName>$displayXml</DisplayName>
  <PublisherDisplayName>$publisherDisplayXml</PublisherDisplayName>
  <Description>On-device subtitle capture and translation for Windows</Description>
  <Logo>Assets\StoreLogo.png</Logo>
 </Properties>
 <Resources><Resource Language="en-us" /></Resources>
 <Dependencies>
  <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19045.0" MaxVersionTested="10.0.26200.0" />
  <PackageDependency Name="Microsoft.VCLibs.140.00.UWPDesktop" MinVersion="14.0.33728.0" Publisher="CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US" />
 </Dependencies>
 <Applications>
  <Application Id="App" Executable="meowcal-sub.exe" uap10:RuntimeBehavior="packagedClassicApp" uap10:TrustLevel="mediumIL">
   <uap:VisualElements DisplayName="$displayXml" Description="On-device subtitle translation" Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" BackgroundColor="transparent" />
  </Application>
 </Applications>
 <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>
"@
}

function Expand-StoreRuntime {
    param(
        [Parameter(Mandatory)][string]$Archive, [Parameter(Mandatory)][string]$Directory,
        [Parameter(Mandatory)][object[]]$Files, [ValidateSet('x64', 'arm64')][string]$Architecture
    )
    if (Test-Path -LiteralPath $Directory) { throw 'The packaged runtime folder must not exist yet.' }
    New-Item -ItemType Directory -Path $Directory -Force | Out-Null
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        foreach ($file in $Files) {
            if ($file.name -notmatch '^[A-Za-z0-9._-]+\.(exe|dll)$') { throw "Unexpected packaged runtime file: $($file.name)" }
            $entry = $zip.GetEntry($file.name)
            if (-not $entry) { throw "The pinned runtime archive has no $($file.name)." }
            $target = Join-Path $Directory $file.name
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target)
            if ((Get-Item -LiteralPath $target).Length -ne $file.sizeBytes -or
                (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash -ne $file.sha256) {
                throw "Packaged runtime integrity check failed: $($file.name)"
            }
            Assert-StorePeArchitecture $target $Architecture
        }
    } finally { $zip.Dispose() }
}

function Get-StoreCoreVersion ([string]$CoreDirectory) {
    $output = & (Join-Path $CoreDirectory 'meowcal-core.exe') --version-json
    if ($LASTEXITCODE -ne 0) { throw 'Core rejected the package it runs from.' }
    return $output | ConvertFrom-Json
}

# Smart App Control accepts the engine only inside the signed package, so the
# package carries it as files beside Core. A pinned Core that predates this
# would never read them, and then the package stays as it was.
function Add-StoreRuntime {
    param(
        [Parameter(Mandatory)][string]$CoreDirectory, [Parameter(Mandatory)][string]$ArchiveDirectory,
        [ValidateSet('x64', 'arm64')][string]$Architecture
    )
    if ('packagedRuntime' -notin (Get-StoreCoreVersion $CoreDirectory).PSObject.Properties.Name) {
        Write-Host 'The pinned Core unpacks its engine itself; the package carries no engine files.'
        return
    }
    $config = Join-Path $PSScriptRoot '../core/config'
    $engine = Get-Content -LiteralPath (Join-Path $config 'engine-manifest.v1.json') -Raw | ConvertFrom-Json
    $pins = Get-Content -LiteralPath (Join-Path $config 'packaged-runtimes.v1.json') -Raw | ConvertFrom-Json
    $rustArchitecture = if ($Architecture -eq 'arm64') { 'aarch64' } else { 'x86_64' }
    $id = ($engine.runtimes | Where-Object architecture -eq $rustArchitecture).id
    $archive = & (Join-Path $PSScriptRoot 'core-runtime-bundle.ps1') -Architecture $Architecture -Directory $ArchiveDirectory
    Expand-StoreRuntime -Archive $archive.Path -Directory (Join-Path $CoreDirectory "runtime/$id") -Files $pins.$id -Architecture $Architecture
    if ((Get-StoreCoreVersion $CoreDirectory).packagedRuntime -ne $id) { throw 'Core did not find the packaged runtime.' }
    Write-Host "Packaged runtime: $id"
}

function Get-StoreMakeAppx {
    $sdkRoot = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' -ErrorAction Stop).KitsRoot10
    $hostArchitecture = if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { 'arm64' } else { 'x64' }
    $tool = Get-ChildItem (Join-Path $sdkRoot 'bin') -Directory |
        Where-Object { $_.Name -match '^10\.0\.\d+\.0$' } |
        Sort-Object { [version]$_.Name } -Descending |
        ForEach-Object { Join-Path $_.FullName "$hostArchitecture\MakeAppx.exe" } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $tool) { throw 'Windows SDK MakeAppx.exe is required.' }
    return $tool
}

function Initialize-StoreVisualAssets {
    param([Parameter(Mandatory)][string]$Layout, [Parameter(Mandatory)][string]$MakeAppx)

    $icons = Join-Path $PSScriptRoot '..\src-tauri\icons'
    $assets = Join-Path $Layout 'Assets'
    New-Item -ItemType Directory -Path $assets -Force | Out-Null
    foreach ($file in @('Square150x150Logo.png', 'Square44x44Logo.png', 'StoreLogo.png')) {
        Copy-Item -LiteralPath (Join-Path $icons $file) -Destination $assets
    }

    # Windows adds a backplate when it cannot find a target-size unplated icon.
    # This mark has enough contrast on both themes without flattening its alpha.
    Add-Type -AssemblyName System.Drawing
    $sourcePath = Join-Path $icons '128x128@2x.png'
    $source = [Drawing.Bitmap]::new($sourcePath)
    try {
        foreach ($size in @(16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256)) {
            $stem = "Square44x44Logo.targetsize-$size"
            $target = Join-Path $assets "$stem.png"
            if ($size -eq $source.Width) {
                Copy-Item -LiteralPath $sourcePath -Destination $target
            } else {
                $icon = [Drawing.Bitmap]::new($size, $size, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
                try {
                    $graphics = [Drawing.Graphics]::FromImage($icon)
                    try {
                        $graphics.CompositingMode = [Drawing.Drawing2D.CompositingMode]::SourceCopy
                        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                        $graphics.DrawImage($source, 0, 0, $size, $size)
                    } finally { $graphics.Dispose() }
                    $icon.Save($target, [Drawing.Imaging.ImageFormat]::Png)
                } finally { $icon.Dispose() }
            }
            foreach ($variant in @('unplated', 'lightunplated')) {
                Copy-Item -LiteralPath $target -Destination (Join-Path $assets "$($stem)_altform-$variant.png")
            }
        }
    } finally { $source.Dispose() }

    $sdkBin = Split-Path $MakeAppx
    $makePri = Join-Path $sdkBin 'MakePri.exe'
    if (-not (Test-Path -LiteralPath $makePri -PathType Leaf)) {
        # Older ARM64 SDKs expose MakePRI only in the x64 tools folder.
        $makePri = Join-Path (Split-Path $sdkBin) 'x64\MakePri.exe'
    }
    if (-not (Test-Path -LiteralPath $makePri -PathType Leaf)) { throw 'Windows SDK MakePri.exe is required.' }

    # Keep the generated index configuration outside the packaged layout.
    $config = Join-Path (Split-Path $Layout) ('store-pri-' + [guid]::NewGuid().ToString('N') + '.xml')
    try {
        & $makePri createconfig /cf $config /dq en-US | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'MakePRI configuration failed.' }
        & $makePri new /pr $Layout /cf $config /of (Join-Path $Layout 'resources.pri') /o | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'MakePRI resource indexing failed.' }
    } finally {
        if (Test-Path -LiteralPath $config) { Remove-Item -LiteralPath $config }
    }
}

Export-ModuleMember -Function Assert-StoreIdentity, Assert-StorePeArchitecture, New-StoreManifest, Get-StoreMakeAppx, Initialize-StoreVisualAssets, Expand-StoreRuntime, Add-StoreRuntime
