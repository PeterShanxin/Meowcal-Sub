# Keep the proxy setting local to the installed application and its Core child.
# Only the connection request for the primary host is counted. No TLS interception.
function Get-TestNetwork([int]$Port) {
    return @{
        HTTPS_PROXY="http://127.0.0.1:$Port"
        NO_PROXY='localhost,127.0.0.1,::1,modelscope.cn,modelscope.com,aliyuncs.com,alicdn.com,github.com,githubusercontent.com,githubassets.com'
    }
}

function Receive-PrimaryAttempts($Listener, $Evidence) {
    while ($Listener.Pending()) {
        $client = $Listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 1500
            $line = [IO.StreamReader]::new($client.GetStream(), [Text.Encoding]::ASCII).ReadLine()
            if ($line -match '^CONNECT huggingface\.co:443 HTTP/1\.[01]$') {
                $Evidence.primaryRejected++
            } else {
                $Evidence.otherRejected++
            }
        } finally { $client.Dispose() }
    }
}

# Core keys a mirror partial by its exact URL and artifact digest. A primary
# download or unrelated temporary file cannot satisfy this check.
function Get-MirrorPartial($Model, $Artifact) {
    if (([uri]$Artifact.url).Host -ne 'huggingface.co' -or
        ([uri]$Artifact.fallbackUrl).Host -ne 'www.modelscope.cn') { throw 'Unexpected model sources.' }
    $key = [Text.Encoding]::UTF8.GetBytes($Artifact.sha256 + $Artifact.fallbackUrl)
    $suffix = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($key)).ToLowerInvariant().Substring(0,32)
    # installer::candidate_path appends .candidate before VerifiedFile::mirror_part
    # replaces the last extension. The original .gguf stays in the partial name.
    return [IO.Path]::ChangeExtension("$Model.candidate", "$suffix.mirror.part")
}

function Measure-MirrorPartial($Path, $Evidence) {
    if (-not [IO.File]::Exists($Path)) { return }
    # Directory metadata can lag while Core writes. Read only the length and
    # share deletion so this observation cannot block promotion of the file.
    $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
    try {
        $file = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        try {
            $Evidence.mirrorBytesObserved = [Math]::Max([long]$Evidence.mirrorBytesObserved, $file.Length)
        } finally { $file.Dispose() }
    } catch [IO.FileNotFoundException] {
        # A rename after Exists does not count as an observation.
    }
}

function Assert-MirrorDownload($Evidence) {
    if ($Evidence.primaryRejected -lt 1 -or $Evidence.otherRejected -ne 0 -or
        $Evidence.fallback -ne $true -or $Evidence.mirrorBytesObserved -lt 1) {
        throw 'Missing evidence for a download through ModelScope.'
    }
    foreach ($name in 'model','runtime') {
        if ($Evidence[$name].verified -ne $true -or $Evidence[$name].sizeMatches -ne $true) {
            throw 'Unverified model or runtime.'
        }
    }
}

function New-LinkedProfile($SettingsDirectory, $TargetDirectory, $Links) {
    Assert-UpgradeHost
    foreach ($name in 'config.json','config.bak.json') {
        $path = Join-Path $SettingsDirectory $name
        $target = Join-Path $TargetDirectory $name
        $item = Get-Item -LiteralPath $path
        if ($item.LinkTarget -or $item.PSIsContainer) { throw 'Unexpected configuration file.' }
        [IO.File]::Move($path, $target)
        $link = [IO.File]::CreateSymbolicLink($path, $target)
        $Links.Add(@{path=$path; target=$target; created=$link.CreationTimeUtc.Ticks})
    }
}

function Test-LinkedProfile($Links, [bool]$Value, [bool]$Installed) {
    $hashes = @()
    $proof = @{linksPreserved=$true; targetsUpdated=$true; expectedEngine=$true}
    foreach ($entry in $Links) {
        $link = Get-Item -LiteralPath $entry.path
        $proof.linksPreserved = $proof.linksPreserved -and $link.LinkType -eq 'SymbolicLink' -and
            $link.LinkTarget -eq $entry.target -and $link.CreationTimeUtc.Ticks -eq $entry.created
        $config = Get-Content -LiteralPath $entry.target -Raw | ConvertFrom-Json
        $proof.targetsUpdated = $proof.targetsUpdated -and $config.minimizeToTray -eq $Value
        $proof.expectedEngine = $proof.expectedEngine -and
            ($null -ne $config.translation.localEngine.managedRuntime) -eq $Installed
        $hashes += (Get-FileHash -LiteralPath $entry.target).Hash
    }
    $proof.backupMatches = $hashes.Count -eq 2 -and $hashes[0] -and $hashes[0] -eq $hashes[1]
    return $proof
}
