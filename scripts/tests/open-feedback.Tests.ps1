#requires -Version 7.0
$ErrorActionPreference = 'Stop'
$openFeedback = Join-Path $PSScriptRoot '../open-feedback.ps1'
$root = Join-Path ([IO.Path]::GetTempPath()) ("feedback test " + [guid]::NewGuid())
$scratch = Join-Path $root 'scratch'
$originalPath, $originalTmp, $originalTemp, $originalLocal = $env:PATH, $env:TMP, $env:TEMP, $env:LOCALAPPDATA
$originalMode = $env:FEEDBACK_STUB_MODE
$probe = $null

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

function Invoke-DefaultRetrieval {
    $watcher = [IO.FileSystemWatcher]::new($scratch)
    $watcher.IncludeSubdirectories = $true
    $watcher.NotifyFilter = 'FileName'
    $id = [guid]::NewGuid().ToString()
    Register-ObjectEvent $watcher Created -SourceIdentifier $id
    try {
        $watcher.EnableRaisingEvents = $true
        try {
            & $openFeedback 184
        } finally {
            # Wait for a marker so even files deleted during retrieval are checked.
            [IO.File]::WriteAllText("$scratch/$id", '')
            [IO.File]::Delete("$scratch/$id")
            while ($true) {
                $created = Wait-Event -SourceIdentifier $id -Timeout 5
                if (!$created) { throw 'Missing file creation marker.' }
                Remove-Event -EventIdentifier $created.EventIdentifier
                $name = $created.SourceEventArgs.Name
                if ($name -eq $id) { break }
                if ($name -notmatch '^meowcal-feedback-[0-9a-f]{32}\\age\\age(-keygen)?\.exe$') {
                    throw "Unexpected temporary file: $name"
                }
            }
        }
    } finally {
        $watcher.Dispose()
        Unregister-Event -SourceIdentifier $id
        Remove-Event -SourceIdentifier $id -ErrorAction SilentlyContinue
    }
}

try {
    $null = New-Item -ItemType Directory -Path $scratch -Force
    $env:TMP = $env:TEMP = $env:LOCALAPPDATA = $scratch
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
        string mode = Environment.GetEnvironmentVariable("FEEDBACK_STUB_MODE");
        if (mode == "closed-input") return 1;
        if (args[0] != "--decrypt" || Console.ReadLine() != "fictional") return 1;
        if (Array.Exists(args, a => a.StartsWith("-o") || a.StartsWith("--output"))) return 1;
        if (mode == "race") File.WriteAllText(Path.Combine(Path.GetTempPath(), "feedback-184.zip"), "other");
        var output = Console.OpenStandardOutput();
        if (mode == "interrupted") {
            output.WriteByte(42);
            return 1;
        }
        if (mode == "oversize") {
            var block = new byte[65536];
            try {
                for (int i = 0; i <= 256; i++) output.Write(block, 0, block.Length);
            } catch (IOException) { return 1; } // The reader closes the pipe at its limit.
            return 0;
        }
        var stream = new MemoryStream();
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, true))
        using (var entry = zip.CreateEntry("sample.bin").Open()) {
            entry.Write(new byte[] { 0, 255, 13, 10 }, 0, 4);
        }
        stream.WriteTo(output);
        return 0;
    }
}
'@ | Set-Content -LiteralPath "$root\stub.cs"
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /r:System.IO.Compression.dll "/out:$root\gh.exe" "$root\stub.cs"
    if ($LASTEXITCODE) { throw 'Could not build the feedback test tools.' }
    $env:PATH = $root

    # Hold the actual pipes so garbage collection cannot hide an unclosed stream.
    $pipes = [Collections.Generic.List[object]]::new()
    $probe = Set-PSBreakpoint -Script $openFeedback -Variable process -Mode Write -Action {
        $pipes.Add(@{
            Mode = $env:FEEDBACK_STUB_MODE
            Input = $process.StandardInput.BaseStream
            Output = if ($env:FEEDBACK_STUB_MODE -ne 'closed-input') { $process.StandardOutput.BaseStream }
        })
        if ($env:FEEDBACK_STUB_MODE -eq 'closed-input') { $null = $process.WaitForExit(5000) }
    }

    $env:FEEDBACK_STUB_MODE = 'default'
    $report = Invoke-DefaultRetrieval
    Assert-Cleanup
    if (@($report).Count -ne 1) { throw 'Expected only the report.' }
    if (($report | Out-String) -match 'sample.bin') { throw 'Private filename in console output.' }
    Assert-Report $report.Zip
    Write-Host 'PASS default retrieval leaves no plaintext on disk.'

    $env:FEEDBACK_STUB_MODE = 'interrupted'
    Assert-Failure { Invoke-DefaultRetrieval } 'could not be decrypted'
    Assert-Failure { & $openFeedback 184 -OutputDirectory $scratch } 'could not be decrypted'
    Assert-Cleanup
    Write-Host 'PASS failed decryption leaves no report in either mode.'

    $env:FEEDBACK_STUB_MODE = 'oversize'
    Assert-Failure { Invoke-DefaultRetrieval } 'too large'
    Assert-Cleanup
    Write-Host 'PASS oversized output is rejected.'

    $env:FEEDBACK_STUB_MODE = 'closed-input'
    try {
        Invoke-DefaultRetrieval
        throw 'Expected a broken input pipe.'
    } catch [IO.IOException] { }
    Assert-Cleanup
    if ($pipes.Count -ne 5) { throw "Expected five decryption processes, observed $($pipes.Count)." }
    $open = foreach ($pipe in $pipes) {
        if ($pipe.Input.CanWrite) { "$($pipe.Mode) stdin" }
        if ($pipe.Output.CanRead) { "$($pipe.Mode) stdout" }
    }
    if ($open) { throw "Decryption pipes left open: $($open -join ', ')" }
    Write-Host 'PASS decryption closes both pipes on success and failure.'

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

    $env:FEEDBACK_STUB_MODE = ''
    # Windows can hold a program file for a moment after it exits.
    $hold = Set-PSBreakpoint -Script $openFeedback -Variable expectedStage -Mode Write -Action {
        $lock = [IO.File]::Open((Join-Path $stage 'age/age.exe'), 'Open', 'Read', 'None')
        $null = Start-ThreadJob { Start-Sleep -Milliseconds 500; ($using:lock).Dispose() }
    }
    try { $null = & $openFeedback 184 } finally { Remove-PSBreakpoint -Breakpoint $hold }
    Assert-Cleanup
    Write-Host 'PASS cleanup waits for a program file that is still in use.'

    $originalDirectory = [Environment]::CurrentDirectory
    Push-Location Env:
    try {
        [Environment]::CurrentDirectory = $root
        Assert-Failure { & $openFeedback 184 -OutputDirectory 'private' } 'file system'
        Set-Location -LiteralPath $scratch
        $saved = & $openFeedback 184 -OutputDirectory 'private'
        if (Test-Path -LiteralPath "$root/private") { throw 'Export used the process directory.' }
        if ($saved -ne (Join-Path $scratch 'private/feedback-184.zip')) { throw 'Unexpected relative export path.' }
        Assert-Report ([IO.Compression.ZipFile]::OpenRead($saved))
    } finally {
        [Environment]::CurrentDirectory = $originalDirectory
        Pop-Location
    }
    Write-Host 'PASS relative export uses the current PowerShell location.'
} finally {
    if ($probe) { Remove-PSBreakpoint -Breakpoint $probe }
    $env:FEEDBACK_STUB_MODE = $originalMode
    $env:PATH, $env:TMP, $env:TEMP, $env:LOCALAPPDATA = $originalPath, $originalTmp, $originalTemp, $originalLocal
    Remove-Item -LiteralPath $root -Force -Recurse
}
