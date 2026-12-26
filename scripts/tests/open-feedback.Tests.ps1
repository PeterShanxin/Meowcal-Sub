#requires -Version 7.0
$ErrorActionPreference = 'Stop'
$openFeedback = Join-Path $PSScriptRoot '../open-feedback.ps1'
$root = Join-Path ([IO.Path]::GetTempPath()) ("feedback test " + [guid]::NewGuid())
$scratch = Join-Path $root 'scratch'
$originalPath, $originalTemp, $originalLocal = $env:PATH, $env:TMP, $env:LOCALAPPDATA
$originalMode = $env:FEEDBACK_STUB_MODE

function Invoke-WebRequest { }
function Get-FileHash {
    @{ Hash = 'c56e8ce22f7e80cb85ad946cc82d198767b056366201d3e1a2b93d865be38154' }
}
function Expand-Archive($LiteralPath, $DestinationPath) {
    $tools = New-Item -ItemType Directory -Path (Join-Path $DestinationPath 'age')
    Copy-Item "$root\gh.exe" "$tools/age-keygen.exe"
    Copy-Item "$root\gh.exe" "$tools/age.exe"
}

function Assert-Report($Zip) {
    try {
        $entry = $Zip.GetEntry('sample.bin').Open()
        try {
            $bytes = [IO.MemoryStream]::new()
            $entry.CopyTo($bytes)
            if (($bytes.ToArray() -join ',') -ne '0,255,13,10') { throw 'ZIP contents changed.' }
        } finally { $entry.Dispose() }
    } finally { $Zip.Dispose() }
}

function Assert-Failure([scriptblock]$Action, [string]$Message) {
    try { & $Action } catch {
        if ($_.Exception.Message -notlike "*$Message*") { throw }
        return
    }
    throw "Expected failure: $Message"
}

function Assert-Cleanup {
    $files = Get-ChildItem -LiteralPath $scratch -File -Recurse -Force
    if ($files) { throw "Default retrieval left files on disk: $($files.Name)" }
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
        if (args[0] == "run") { Console.WriteLine("Workflow status"); return 0; }
        if (args[0] != "--decrypt" || Console.ReadLine() != "fictional") return 1;
        string mode = Environment.GetEnvironmentVariable("FEEDBACK_STUB_MODE");
        if (mode == "race") File.WriteAllText(Path.Combine(Path.GetTempPath(), "feedback-184.zip"), "other");
        var output = Console.OpenStandardOutput();
        if (mode == "interrupted") {
            output.WriteByte(42);
            return 1;
        }
        if (mode == "oversize") {
            var block = new byte[65536];
            for (int i = 0; i <= 256; i++) output.Write(block, 0, block.Length);
            return 0;
        }
        var stream = new MemoryStream();
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, true))
        using (var entry = zip.CreateEntry("sample.bin").Open()) {
            entry.Write(new byte[] { 0, 255, 13, 10 }, 0, 4);
        }
        int target = Array.IndexOf(args, "-o");
        if (target >= 0) File.WriteAllBytes(args[target + 1], stream.ToArray());
        else stream.WriteTo(output);
        return 0;
    }
}
'@ | Set-Content -LiteralPath "$root\stub.cs"
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /r:System.IO.Compression.dll "/out:$root\gh.exe" "$root\stub.cs"
    if ($LASTEXITCODE) { throw 'Could not build the feedback test tools.' }
    $env:PATH = $root

    $env:FEEDBACK_STUB_MODE = ''
    $report = & $openFeedback 184
    Assert-Cleanup
    if (@($report).Count -ne 1) { throw 'Expected only the report.' }
    if (($report | Out-String) -match 'sample.bin') { throw 'Private filename in console output.' }
    Assert-Report $report.Zip
    Write-Host 'PASS default retrieval leaves no plaintext on disk.'

    $env:FEEDBACK_STUB_MODE = 'interrupted'
    Assert-Failure { & $openFeedback 184 } 'could not be decrypted'
    Assert-Failure { & $openFeedback 184 -OutputDirectory $scratch } 'could not be decrypted'
    Assert-Cleanup
    Write-Host 'PASS failed decryption leaves no report in either mode.'

    $env:FEEDBACK_STUB_MODE = 'oversize'
    Assert-Failure { & $openFeedback 184 } 'too large'
    Assert-Cleanup
    Write-Host 'PASS oversized output is rejected.'

    $env:FEEDBACK_STUB_MODE = ''
    $destination = Join-Path $scratch 'feedback-184.zip'
    $saved = & $openFeedback 184 -OutputDirectory $scratch
    if (@($saved).Count -ne 1 -or $saved -ne $destination) { throw 'Unexpected export path.' }
    Assert-Report ([IO.Compression.ZipFile]::OpenRead($destination))
    Write-Host 'PASS explicit export preserves binary contents.'

    Assert-Failure { & $openFeedback 184 -OutputDirectory $scratch } 'already exists'
    Assert-Report ([IO.Compression.ZipFile]::OpenRead($destination))
    Remove-Item -LiteralPath $destination
    Assert-Cleanup
    Write-Host 'PASS existing export is preserved.'

    $env:FEEDBACK_STUB_MODE = 'race'
    Assert-Failure { & $openFeedback 184 -OutputDirectory $scratch } 'Move'
    if ([IO.File]::ReadAllText($destination) -ne 'other') { throw 'Concurrent export overwritten.' }
    Remove-Item -LiteralPath $destination
    Assert-Cleanup
    Write-Host 'PASS failed move preserves the other file and removes partial output.'
} finally {
    $env:FEEDBACK_STUB_MODE = $originalMode
    $env:PATH, $env:TMP, $env:LOCALAPPDATA = $originalPath, $originalTemp, $originalLocal
    Remove-Item -LiteralPath $root -Force -Recurse
}
