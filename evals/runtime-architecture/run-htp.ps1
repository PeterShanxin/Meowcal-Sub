[CmdletBinding()]
param(
    [string]$Model,
    [string]$ArtifactRoot = $PSScriptRoot
)
# The portable local replay contains lib/, geniex-worker.exe and tokens.json.
$ErrorActionPreference = 'Stop'
if (-not $Model) {
    $pattern = Join-Path $env:LOCALAPPDATA 'Meowcal/Core/sub1/*/*/aarch64/models/hy-mt1.5-1.8b-q4/HY-MT1.5-1.8B-Q4_K_M.gguf'
    $candidate = Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $candidate) { throw 'Pass -Model with the path to the reviewed HY-MT1.5 Q4_K_M GGUF.' }
    $Model = $candidate.FullName
}
$Model = (Resolve-Path -LiteralPath $Model).ProviderPath
$expected = '4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7'
if ((Get-FileHash -LiteralPath $Model -Algorithm SHA256).Hash -ne $expected) {
    throw 'The supplied GGUF does not match the reviewed Q4_K_M model.'
}
$root = (Resolve-Path -LiteralPath $ArtifactRoot).ProviderPath
$lib = Join-Path $root 'lib'
$plugin = Join-Path $lib 'llama_cpp'
$catalog = Get-AuthenticodeSignature -LiteralPath (Join-Path $plugin 'libggml-htp.cat')
if ($catalog.Status -ne 'Valid') { throw "HTP catalog signature: $($catalog.Status)" }
$ids = (Get-Content -Raw -LiteralPath (Join-Path $root 'tokens.json') | ConvertFrom-Json).clock
$start = [System.Diagnostics.ProcessStartInfo]::new((Join-Path $root 'geniex-worker.exe'))
$start.WorkingDirectory = $root
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$start.Environment['PATH'] = "$lib;$plugin;" + $env:PATH
$start.Environment['GENIEX_PLUGIN_PATH'] = $lib
$start.Environment['ADSP_LIBRARY_PATH'] = $plugin
$start.ArgumentList.Add($Model)
$start.ArgumentList.Add('HTP0')
$process = [System.Diagnostics.Process]::Start($start)
try {
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    $process.StandardInput.WriteLine(($ids -join ' '))
    $process.StandardInput.Close()
    if (-not $process.WaitForExit(45000)) { throw 'NPU worker timed out.' }
    $output = $stdout.GetAwaiter().GetResult()
    $diagnostic = $stderr.GetAwaiter().GetResult()
    if ($process.ExitCode -ne 0) {
        $tail = ($diagnostic.TrimEnd() -split '\r?\n' | Select-Object -Last 2) -join ' '
        throw "NPU worker exited with code $($process.ExitCode). $tail"
    }
    $pieces = foreach ($line in ($output -split '\r?\n')) {
        if ($line.StartsWith('piece ')) { $line.Substring(6) }
    }
    $translation = [Text.Encoding]::UTF8.GetString([Convert]::FromHexString(($pieces -join '')))
    if ([string]::IsNullOrWhiteSpace($translation)) { throw 'No translation received.' }
    $translation
} finally {
    if (-not $process.HasExited) { $process.Kill($true); $process.WaitForExit() }
    $process.Dispose()
}
