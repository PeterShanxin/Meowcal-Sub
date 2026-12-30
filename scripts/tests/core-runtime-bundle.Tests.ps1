$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '..\runtime-archive.psm1') -Force
function Assert-Throws([scriptblock]$Action, [string]$Message) {
    try { & $Action } catch {
        if ($_.Exception.Message -notlike "*$Message*") { throw }
        return
    }
    throw "Expected rejection: $Message"
}
$root = Join-Path ([IO.Path]::GetTempPath()) ('meowcal-runtime-bundle-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
try {
    $files = [ordered]@{ 'a.exe' = 'program ' * 200; 'libomp140.test.dll' = 'microsoft ' * 200; 'z.dll' = 'library ' * 200; 'libomp.dll' = 'llvm' }
    foreach ($name in $files.Keys) { [IO.File]::WriteAllText((Join-Path $root $name), $files[$name]) }
    $upstream = Join-Path $root 'upstream.zip'
    $donor = Join-Path $root 'donor.zip'
    $bundle = Join-Path $root 'bundle.zip'
    Compress-Archive -LiteralPath (@('a.exe', 'libomp140.test.dll', 'z.dll') | ForEach-Object { Join-Path $root $_ }) -DestinationPath $upstream
    Compress-Archive -LiteralPath (Join-Path $root 'libomp.dll') -DestinationPath $donor

    $library = Get-RuntimeEntry -Archive $donor -Name 'libomp.dll'
    if ($library.Sha256 -ne (Get-FileHash -LiteralPath (Join-Path $root 'libomp.dll')).Hash) { throw 'Unexpected library content.' }
    Assert-Throws { Assert-RuntimeOpenMp -Archive $upstream -Sha256 $library.Sha256 } 'may not be redistributed: libomp140.test.dll'
    Set-RuntimeEntry -Source $upstream -Destination $bundle -Name 'libomp140.test.dll' -Content $library
    Assert-RuntimeOpenMp -Archive $bundle -Sha256 $library.Sha256

    # Extraction also checks each entry's CRC and offsets.
    $unpacked = Join-Path $root 'unpacked'
    Expand-Archive -LiteralPath $bundle -DestinationPath $unpacked
    $expected = @{ 'a.exe' = $files['a.exe']; 'libomp140.test.dll' = 'llvm'; 'z.dll' = $files['z.dll'] }
    $names = @(Get-ChildItem -LiteralPath $unpacked).Name
    if ($names.Count -ne $expected.Count) { throw 'The bundle must keep the upstream file list.' }
    foreach ($name in $expected.Keys) {
        if ([IO.File]::ReadAllText((Join-Path $unpacked $name)) -ne $expected[$name]) { throw "Unexpected bundled file: $name" }
    }
    Assert-Throws { Set-RuntimeEntry -Source $upstream -Destination $bundle -Name 'other.dll' -Content $library } 'exactly one other.dll'
    Assert-Throws { Set-RuntimeEntry -Source (Join-Path $root 'a.exe') -Destination $bundle -Name 'a.exe' -Content $library } 'Unsupported'
    Assert-Throws { Get-RuntimeEntry -Archive $donor -Name 'other.dll' } 'has no other.dll'
    $none = Join-Path $root 'none.zip'
    Compress-Archive -LiteralPath (Join-Path $root 'a.exe') -DestinationPath $none
    Assert-Throws { Assert-RuntimeOpenMp -Archive $none -Sha256 $library.Sha256 } 'has no OpenMP'
} finally {
    Remove-Item -LiteralPath $root -Recurse -Force
}

# Every runtime names its downloads and the library that they replace.
$config = Join-Path $PSScriptRoot '../../core/config'
$engine = Get-Content -LiteralPath (Join-Path $config 'engine-manifest.v1.json') -Raw | ConvertFrom-Json
$sources = Get-Content -LiteralPath (Join-Path $config 'runtime-sources.v1.json') -Raw | ConvertFrom-Json
$pins = Get-Content -LiteralPath (Join-Path $config 'packaged-runtimes.v1.json') -Raw | ConvertFrom-Json
$microsoft = @(
    '4a20c1e5c115c29771a12324513eb109badac72180f79481527ad79d996ffb33',
    'f87c3f333de0b09eda4e76096ad642a82f7ef8da350b22b7fc10b7b34ec51a23'
)
foreach ($runtime in $engine.runtimes) {
    $source = $sources.($runtime.id)
    $library = @($pins.($runtime.id) | Where-Object name -eq $source.openmp.replaces)
    if ($library.Count -ne 1) { throw "No OpenMP pin for $($runtime.id)." }
    if ($library[0].sha256 -in $microsoft) { throw "Microsoft's OpenMP library may not be redistributed." }
    if ($runtime.archive.sha256 -eq $source.archive.sha256) { throw "Core must embed the assembled archive, not the upstream one." }
    if ('llvm-openmp' -notin $runtime.archive.licenseIds) { throw 'The LLVM license must be recorded.' }
}
Write-Host 'Core runtime bundle contracts passed.'
