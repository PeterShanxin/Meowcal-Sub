param(
    [Parameter(Mandatory)][string]$Headers,
    [Parameter(Mandatory)][string]$Runtime,
    [Parameter(Mandatory)][string]$Output,
    [switch]$GenieX
)
# Run in a matching MSVC developer shell, with the b10155 public headers.
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Output | Out-Null
$target = if ($GenieX) { 'geniex-worker' } else { 'direct' }
$dlls = if ($GenieX) { @('geniex') } else { @('llama', 'ggml') }
$source = Join-Path $PSScriptRoot "$target.cpp"
Push-Location $Output
try {
    foreach ($dll in $dlls) {
        $exports = & dumpbin /nologo /exports (Join-Path $Runtime "$dll.dll")
        if ($LASTEXITCODE) { throw "dumpbin $dll failed" }
        $names = foreach ($line in $exports) {
            if ($line -match '^\s*\d+\s+[A-F0-9]+\s+[A-F0-9]+\s+(\w+)\s*$') { $Matches[1] }
        }
        if (!$names) { throw "No exports for $dll" }
        @("LIBRARY $dll.dll", 'EXPORTS') + $names | Set-Content "$dll.def" -Encoding ascii
        & lib /nologo "/def:$dll.def" "/out:$dll.lib" "/machine:$env:VSCMD_ARG_TGT_ARCH"
        if ($LASTEXITCODE) { throw "lib $dll failed" }
    }
    $libs = @($dlls | ForEach-Object { "$_.lib" })
    & cl /nologo /std:c++17 /O2 /EHsc "/I$Headers" $source $libs "/Fe:$target.exe"
    if ($LASTEXITCODE) { throw 'Direct worker build failed' }
} finally { Pop-Location }
