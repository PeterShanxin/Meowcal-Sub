Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Get-RuntimeEntry {
    param([Parameter(Mandatory)][string]$Archive, [Parameter(Mandatory)][string]$Name)
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        $entry = $zip.GetEntry($Name)
        if (-not $entry) { throw "The runtime archive has no $Name." }
        $stream = $entry.Open()
        $bytes = [IO.MemoryStream]::new()
        try { $stream.CopyTo($bytes) } finally { $stream.Dispose() }
        [pscustomobject]@{
            Bytes = $bytes.ToArray()
            Crc32 = $entry.Crc32
            Sha256 = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes.ToArray()))
        }
    } finally { $zip.Dispose() }
}

# Core pins the finished archive by hash. A zip library would recompress or
# rewrite the other entries, and its output changes with its version, so this
# copies their bytes and stores the new file uncompressed.
function Set-RuntimeEntry {
    param(
        [Parameter(Mandatory)][string]$Source, [Parameter(Mandatory)][string]$Destination,
        [Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][object]$Content
    )
    $zip = [IO.File]::ReadAllBytes($Source)
    $end = $zip.Length - 22
    if ($end -lt 0 -or [BitConverter]::ToUInt32($zip, $end) -ne 0x06054b50) { throw 'Unsupported runtime archive layout.' }
    [int]$directory = [BitConverter]::ToUInt32($zip, $end + 16)
    $records = [Collections.Generic.List[object]]::new()
    for ($at = $directory; $at -lt $end; ) {
        if ([BitConverter]::ToUInt32($zip, $at) -ne 0x02014b50) { throw 'Unsupported runtime archive layout.' }
        $nameLength = [BitConverter]::ToUInt16($zip, $at + 28)
        $records.Add([pscustomobject]@{
            At = $at - $directory
            Name = [Text.Encoding]::UTF8.GetString($zip, $at + 46, $nameLength)
            Local = [int][BitConverter]::ToUInt32($zip, $at + 42)
        })
        $at += 46 + $nameLength + [BitConverter]::ToUInt16($zip, $at + 30) + [BitConverter]::ToUInt16($zip, $at + 32)
    }
    $target = @($records | Where-Object Name -ceq $Name)
    if ($target.Count -ne 1) { throw "The runtime archive must hold exactly one $Name." }
    $start = $target[0].Local
    $next = (@($records.Local | Where-Object { $_ -gt $start }) + $directory | Measure-Object -Minimum).Minimum

    # Signature, version, flags, method, time, date, CRC, both sizes, name length and extra length.
    $size = [BitConverter]::GetBytes([uint32]$Content.Bytes.Length)
    $crc = [BitConverter]::GetBytes([uint32]$Content.Crc32)
    $nameBytes = [Text.Encoding]::UTF8.GetBytes($Name)
    $header = [byte[]]::new(30)
    [Array]::Copy($zip, $start, $header, 0, 30)
    foreach ($field in @(@(6, [byte[]](0, 0, 0, 0)), @(14, $crc), @(18, $size), @(22, $size),
            @(26, [BitConverter]::GetBytes([uint16]$nameBytes.Length)), @(28, [byte[]](0, 0)))) {
        $field[1].CopyTo($header, $field[0])
    }
    $shift = 30 + $nameBytes.Length + $Content.Bytes.Length - ($next - $start)

    $tail = [byte[]]::new($zip.Length - $directory)
    [Array]::Copy($zip, $directory, $tail, 0, $tail.Length)
    foreach ($record in $records | Where-Object Local -gt $start) {
        [BitConverter]::GetBytes([uint32]($record.Local + $shift)).CopyTo($tail, $record.At + 42)
    }
    foreach ($field in @(@(8, [byte[]](0, 0, 0, 0)), @(16, $crc), @(20, $size), @(24, $size))) {
        $field[1].CopyTo($tail, $target[0].At + $field[0])
    }
    [BitConverter]::GetBytes([uint32]($directory + $shift)).CopyTo($tail, $tail.Length - 6)

    $output = [IO.File]::Create($Destination)
    try {
        $output.Write($zip, 0, $start)
        $output.Write($header, 0, $header.Length)
        $output.Write($nameBytes, 0, $nameBytes.Length)
        $output.Write($Content.Bytes, 0, $Content.Bytes.Length)
        $output.Write($zip, $next, $directory - $next)
        $output.Write($tail, 0, $tail.Length)
    } finally { $output.Dispose() }
}

# Microsoft's OpenMP libraries come from debug_nonredist, which it does not
# allow anyone to redistribute. Only the pinned LLVM build may be in the archive.
function Assert-RuntimeOpenMp {
    param([Parameter(Mandatory)][string]$Archive, [Parameter(Mandatory)][string]$Sha256)
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try { $names = @($zip.Entries.FullName | Where-Object { $_ -match '(^|/)(lib|vc)i?omp[^/]*\.dll$' }) }
    finally { $zip.Dispose() }
    if ($names.Count -eq 0) { throw 'The runtime archive has no OpenMP library.' }
    foreach ($name in $names) {
        if ((Get-RuntimeEntry -Archive $Archive -Name $name).Sha256 -ne $Sha256) {
            throw "The runtime archive holds an OpenMP library that may not be redistributed: $name"
        }
    }
}

Export-ModuleMember -Function Get-RuntimeEntry, Set-RuntimeEntry, Assert-RuntimeOpenMp
