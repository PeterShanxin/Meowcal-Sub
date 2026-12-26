#requires -Version 7.0
$ErrorActionPreference = 'Stop'
$openFeedback = Join-Path $PSScriptRoot '../open-feedback.ps1'
$root = Join-Path ([IO.Path]::GetTempPath()) ("feedback test " + [guid]::NewGuid())
$scratch = Join-Path $root 'scratch'
$originalPath, $originalTemp, $originalLocal = $env:PATH, $env:TMP, $env:LOCALAPPDATA

function Invoke-WebRequest { }
function Get-FileHash {
    @{ Hash = 'c56e8ce22f7e80cb85ad946cc82d198767b056366201d3e1a2b93d865be38154' }
}
function Expand-Archive($LiteralPath, $DestinationPath) {
    $tools = New-Item -ItemType Directory -Path (Join-Path $DestinationPath 'age')
    Copy-Item "$root\gh.exe" "$tools/age-keygen.exe"
    Copy-Item "$root\gh.exe" "$tools/age.exe"
}

try {
    $null = New-Item -ItemType Directory -Path $scratch -Force
    $env:TMP = $env:LOCALAPPDATA = $scratch
    # Use real process pipes with a single offline stand-in for gh, age-keygen and age.
    @'
using System;
using System.IO;
using System.IO.Compression;
class Stub {
    static int Main(string[] args) {
        if (args.Length == 0) { Console.WriteLine("fictional"); return 0; }
        if (args[0] == "-y") { Console.WriteLine("age1" + new string('a', 58)); return 0; }
        if (args[0] == "api") { Console.WriteLine("123"); return 0; }
        if (args[0] == "run") return 0;
        if (args[0] != "--decrypt" || Console.ReadLine() != "fictional") return 1;
        int output = Array.IndexOf(args, "-o");
        using (var stream = output < 0 ? Console.OpenStandardOutput() : File.Create(args[output + 1]))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create))
        using (var entry = zip.CreateEntry("sample.bin").Open()) {
            entry.Write(new byte[] { 0, 255, 13, 10 }, 0, 4);
        }
        return 0;
    }
}
'@ | Set-Content -LiteralPath "$root\stub.cs"
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /r:System.IO.Compression.dll "/out:$root\gh.exe" "$root\stub.cs"
    if ($LASTEXITCODE) { throw 'Could not build the feedback test tools.' }
    $env:PATH = $root

    $report = & $openFeedback 184
    $files = Get-ChildItem -LiteralPath $scratch -File -Recurse -Force
    if ($files) { throw "Default retrieval left files on disk: $($files.Name)" }
    Write-Host 'PASS default retrieval leaves no plaintext on disk.'
} finally {
    $env:PATH, $env:TMP, $env:LOCALAPPDATA = $originalPath, $originalTemp, $originalLocal
    Remove-Item -LiteralPath $root -Force -Recurse
}
