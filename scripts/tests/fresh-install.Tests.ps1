# Synthetic fixtures only. No network listener, installation or real profiles.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/fresh-checks.ps1"
. "$PSScriptRoot/fresh-setup.ps1"

function Assert-Rejected([scriptblock]$Action) {
    try { & $Action } catch { return }
    throw 'Expected incomplete evidence to be rejected.'
}

$workflow = Get-Content "$PSScriptRoot/../../.github/workflows/fresh-install.yml" -Raw
if ($workflow -match 'pull_request|matrix:|windows-11-arm|secrets:|: write' -or
    $workflow -notmatch 'UPGRADE_ARCH: x64' -or $workflow -notmatch 'runs-on: windows-2025' -or
    $workflow -notmatch "github.ref == 'refs/heads/main'" -or $workflow -notmatch 'inputs.model_terms' -or
    $workflow -notmatch 'upgrade-assets.ps1 -CandidateOnly') { throw 'Unexpected test scope.' }

$probe = Get-Content "$PSScriptRoot/fresh-install.ps1" -Raw
$previous = -1
foreach ($marker in 'New-LinkedProfile', '$result.beforeDownload = Test-LinkedProfile', 'Complete-FreshSetup',
    'Test-FreshTranslation', '$result.settings = Test-LinkedProfile', '$result.reopened = Test-LinkedProfile') {
    $position = $probe.IndexOf($marker)
    if ($position -le $previous) { throw 'Expected linked settings before Setup and verification after translation and restart.' }
    $previous = $position
}

$network = Get-TestNetwork 32123
if ($network.HTTPS_PROXY -ne 'http://127.0.0.1:32123' -or
    $network.NO_PROXY -match 'huggingface|\*' -or 'modelscope.cn' -notin $network.NO_PROXY.Split(',')) {
    throw 'Invalid test network.'
}

function New-FakeListener($HostName) {
    $data = [Text.Encoding]::ASCII.GetBytes("CONNECT $($HostName):443 HTTP/1.1" + [Environment]::NewLine)
    $client = [pscustomobject]@{stream=[IO.MemoryStream]::new($data);ReceiveTimeout=0}
    $client | Add-Member ScriptMethod GetStream { $this.stream }
    $client | Add-Member ScriptMethod Dispose { $this.stream.Dispose() }
    $listener = [pscustomobject]@{client=$client;waiting=$true}
    $listener | Add-Member ScriptMethod Pending { return $this.waiting }
    $listener | Add-Member ScriptMethod AcceptTcpClient { $this.waiting=$false; return $this.client }
    return $listener
}

$model = (Get-Content "$PSScriptRoot/../../core/config/engine-manifest.v1.json" -Raw | ConvertFrom-Json).model.artifact
$part = Get-MirrorPartial $model.fileName $model
$knownName = 'HY-MT1.5-1.8B-Q4_K_M.gguf.2f94117ecdfc95015c2b013a47a85a6c.mirror.part'
if ($part -cne $knownName) {
    throw 'ModelScope partial does not match the reviewed download manifest.'
}
# Mirror Core 0.3.3 staging a .gguf.candidate, with an independent filename
# fixture. A final model or the old probe's extensionless name must not count.
$fixture = [IO.Directory]::CreateTempSubdirectory('meowcal-partial-')
$staged = Join-Path $fixture.FullName $knownName
$wrong = Join-Path $fixture.FullName ($knownName.Replace('.gguf.', '.'))
$final = Join-Path $fixture.FullName 'HY-MT1.5-1.8B-Q4_K_M.gguf'
try {
    $observed = @{mirrorBytesObserved=0L}
    $watched = Get-MirrorPartial $final $model
    [IO.File]::WriteAllBytes($wrong, [byte[]]::new(8))
    [IO.File]::WriteAllBytes($final, [byte[]]::new(9))
    Measure-MirrorPartial $watched $observed
    if ($observed.mirrorBytesObserved -ne 0) { throw 'Counted unrelated model bytes.' }
    $writer = [IO.File]::Open($staged, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
    try {
        Measure-MirrorPartial $watched $observed
        if ($observed.mirrorBytesObserved -ne 0) { throw 'Counted an empty mirror file.' }
        $writer.Write([byte[]]::new(17), 0, 17)
        $writer.Flush()
        Measure-MirrorPartial $watched $observed
    } finally { $writer.Dispose() }
    [IO.File]::Delete($staged)
    Measure-MirrorPartial $watched $observed
    if ($observed.mirrorBytesObserved -ne 17) { throw 'Missing or lost the open mirror file observation.' }
} finally {
    foreach ($path in $staged,$wrong,$final) { [IO.File]::Delete($path) }
    $fixture.Delete()
}
$model.fallbackUrl = 'https://invalid.example/'
Assert-Rejected { Get-MirrorPartial $model.fileName $model }
$evidence = @{
    primaryRejected=0; otherRejected=0; fallback=$true; mirrorBytesObserved=64
    model=@{verified=$true;sizeMatches=$true}; runtime=@{verified=$true;sizeMatches=$true}
}
Assert-Rejected { Assert-MirrorDownload $evidence }
Receive-PrimaryAttempts (New-FakeListener 'huggingface.co') $evidence
Assert-MirrorDownload $evidence
$evidence.fallback = $false
Assert-Rejected { Assert-MirrorDownload $evidence }
$evidence.fallback = $true
$evidence.mirrorBytesObserved = 0
Assert-Rejected { Assert-MirrorDownload $evidence }
$evidence.mirrorBytesObserved = 64
$evidence.runtime.verified = $false
Assert-Rejected { Assert-MirrorDownload $evidence }
$evidence.runtime.verified = $true
Receive-PrimaryAttempts (New-FakeListener 'huggingface.co.invalid') $evidence
Assert-Rejected { Assert-MirrorDownload $evidence }

$report = @{
    sample=@{sourceLength=10;outputLength=8;different=$true;visible=$true}
    homeVisible=$true
    sentence=@{local=$true;translated=$true;different=$true;outputLength=9;chinese=$true}
}
Assert-TranslationEvidence $report
foreach ($case in @(@('sample','different'),@('sentence','translated'),@('sentence','local'),@('sentence','chinese'))) {
    $report[$case[0]][$case[1]] = $false
    Assert-Rejected { Assert-TranslationEvidence $report }
    $report[$case[0]][$case[1]] = $true
}
$report.sample.outputLength = 0
Assert-Rejected { Assert-TranslationEvidence $report }
$report.sample.outputLength = 8
$report.homeVisible = $false
Assert-Rejected { Assert-TranslationEvidence $report }

& {
    $links = @(@{path='first';target='a';created=6},@{path='second';target='b';created=7})
    $fixtures = @{
        first=@{LinkType='SymbolicLink';LinkTarget='a';CreationTimeUtc=@{Ticks=6}}
        second=@{LinkType='SymbolicLink';LinkTarget='b';CreationTimeUtc=@{Ticks=7}}
    }
    function Get-Item($LiteralPath) { return $fixtures[$LiteralPath] }
    function Get-Content($LiteralPath,[switch]$Raw) {
        if ($beforeInstall) { return '{"minimizeToTray":false,"translation":{"localEngine":{}}}' }
        return '{"minimizeToTray":false,"translation":{"localEngine":{"managedRuntime":{}}}}'
    }
    function Get-FileHash($LiteralPath) { return @{Hash=$fixtureDigests[$LiteralPath]} }
    $fixtureDigests = @{a='same';b='same'}
    $beforeInstall = $true
    if ((Test-LinkedProfile $links $false $false).Values -contains $false) { throw 'Setup profile rejected.' }
    if ((Test-LinkedProfile $links $false $true).expectedEngine) { throw 'Missing engine accepted.' }
    $beforeInstall = $false
    if ((Test-LinkedProfile $links $false $true).Values -contains $false) { throw 'Valid backup rejected.' }
    if ((Test-LinkedProfile $links $false $false).expectedEngine) { throw 'Pre-existing installation accepted.' }
    $fixtureDigests.b = 'stale'
    $fixtures.second.LinkType = 'File'
    $bad = Test-LinkedProfile $links $true $true
    if ($bad.linksPreserved -or $bad.backupMatches -or $bad.targetsUpdated) { throw 'Bad linked save accepted.' }
}
Write-Host 'Fresh install contract tests passed.'
