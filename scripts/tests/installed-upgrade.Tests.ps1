# No downloads, installs, certificate changes, real profiles or event recording.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/upgrade-contract.ps1"
. "$PSScriptRoot/upgrade-traffic.ps1"
. "$PSScriptRoot/upgrade-probe.ps1"

function Assert-Rejected([scriptblock]$Action, [string]$Expected) {
    try { & $Action } catch {
        if ($_.Exception.Message -like "*$Expected*") { return }
        throw
    }
    throw "Expected rejection: $Expected"
}

$sha = 'a' * 40
$run = @{
    id=12345678901L; event='workflow_dispatch'; path='.github/workflows/release-preflight.yml'
    repository=@{id=1;full_name='PeterShanxin/Meowcal-Sub'}; head_repository=@{id=1}
    actor=@{login='PeterShanxin'}; triggering_actor=@{login='ianmeowmeow'}
    status='completed'; conclusion='success'; head_branch='main'; head_sha=$sha
}
Assert-Preflight $run '12345678901' $sha
foreach ($case in @(
    @{head_sha='b' * 40}, @{head_repository=@{id=2}}, @{head_branch='feature'}, @{event='pull_request'},
    @{path='.github/workflows/package.yml'}, @{id=998}, @{actor=@{login='stranger'}},
    @{triggering_actor=@{login='stranger'}}, @{conclusion='failure'}, @{status='in_progress'}
)) {
    $bad = $run.Clone()
    foreach ($key in $case.Keys) { $bad[$key] = $case[$key] }
    Assert-Rejected { Assert-Preflight $bad '12345678901' $sha } 'main release preflight'
}

$artifact = @{
    id=11; expired=$false; digest='sha256:' + ('0' * 64)
    workflow_run=@{id=$run.id; repository_id=1; head_repository_id=1; head_branch='main'; head_sha=$sha}
}
Assert-UpgradeArtifact $artifact $run
Assert-Rejected { Assert-UpgradeDigest $PSCommandPath $artifact.digest } 'SHA-256 mismatch'
$artifact.workflow_run.head_sha = 'f' * 40
Assert-Rejected { Assert-UpgradeArtifact $artifact $run } 'provenance'
$artifact.workflow_run.head_sha = $sha
$artifact.expired = $true
Assert-Rejected { Assert-UpgradeArtifact $artifact $run } 'provenance'

function New-Packet($ProcessId, $Kind, $From, $To) {
    [pscustomobject]@{
        ProviderName='Microsoft-Windows-Kernel-Network'; Id=$Kind; ProcessId=4
        Properties=@(@{Value=$ProcessId},@{Value=120},@{Value=$To},@{Value=$From})
    }
}
$loopback = [uint32]16777343
$v6 = [Net.IPAddress]::IPv6Loopback.GetAddressBytes()
function Get-WinEvent($Path, [switch]$Oldest) {
    New-Packet 21 10 $loopback $loopback
    New-Packet 22 27 $v6 $v6
    New-Packet 23 11 ([uint32]12345) $loopback
    New-Packet 99 11 $loopback ([uint32]12345)
}
$counts = Get-UpgradeTraffic @{20='app';21='core';22='server'}
Assert-UpgradeTraffic $counts
if ($counts.core.localBytes -ne 120 -or $counts.server.localBytes -ne 120) { throw 'Incorrect traffic totals.' }
$counts.core.localBytes = 0
Assert-Rejected { Assert-UpgradeTraffic $counts } 'positive control'
$counts.core.localBytes = 120
Add-Traffic $counts.core 11 ([uint32]12345) $loopback 456
Assert-Rejected { Assert-UpgradeTraffic $counts } 'external app traffic'
if ($counts.core.receivedBytes -ne 456) { throw 'Missing download bytes.' }
$workers = Get-UpgradeTraffic @{20='app';21='core';22='server';23='core'}
Assert-Rejected { Assert-UpgradeTraffic $workers } 'external app traffic'
if ($workers.core.receivedBytes -ne 120) { throw 'Second Core worker was not counted.' }

# Exercise both restart checks with a synthetic controller and Core registration.
$coreRoot = Join-Path $PSScriptRoot 'virtual'
$install = $coreRoot
$machine = 'x86_64'
$identifier = 'com.meowcal.sub'
$manifest = Get-Content "$PSScriptRoot/../../core/config/engine-manifest.v1.json" -Raw | ConvertFrom-Json
$runtime = $manifest.runtimes | Where-Object architecture -eq $machine
$result = @{webviews=@{};stage='old-start'}
$launch = @{HasExited=$false}
$store = $false
function Get-NetTCPConnection { @{OwningProcess=1} }
function Assert-BenchmarkEndpoint { $script:ownedEndpoint = $true }
function Connect-AppWebView($Url) {
    if (-not $script:ownedEndpoint) { throw 'Unchecked endpoint.' }
}
$processes = @{}
$appPid = 20
function Wait-Check($Expression) {}
function Invoke-RestMethod($Uri,$TimeoutSec) { [pscustomobject]@{url=$page} }
function Invoke-AppScript($Expression) {
    switch -Wildcard ($Expression) {
        '*get_settings*' { $fixture }
        '*getVersion*' { $version }
        '*usage_status*' { @{available=$false;enabled=$enabled;ask=$false} }
        '*controller.engines.ready()*' { $script:readyCalled = $true }
        '*wizard_test_translation*' {
            if (-not $script:readyCalled) { throw 'Translation preceded readiness.' }
            $script:sampleCalled = $true
            return -not $script:sampleFailed
        }
        default { $true }
    }
}
function Get-AssetProof($Path,$Expected) {
    if (-not $script:sampleCalled) { throw 'The files are imported only on first readiness.' }
    if ($script:missingArchive -and $Path -like '*.zip') { return @{present=$false} }
    return @{present=$true;verified=$true;identified=$true;sha256=$Expected.sha256;id='0x01'}
}
function Get-Process($Name) {
    if ($Name -eq 'meowcal-core') {
        foreach ($child in 21,23) { [pscustomobject]@{Id=$child; Path=(Join-Path $install 'resources\core\meowcal-core.exe')} }
        [pscustomobject]@{Id=24; Path='unrelated'}
    }
    else { [pscustomobject]@{Id=22; Path=$engine.managedRuntime.executablePath} }
}

$page = 'http://tauri.localhost/'
Wait-Page
$webview = $result.webviews['old-start']
if (-not $webview.connected -or -not $webview.ownerVerified -or $webview.mainCount -ne 1) {
    throw 'Expected verified direct WebView.'
}
$launch.HasExited = $true
Assert-Rejected { Wait-Page } 'exited'
if ($result.webviews['old-start'].processAlive) { throw 'Missing early exit diagnostic.' }
$engine = @{cpuOnly=$true;managedRuntime=@{}}
$fixture = @{sourceLanguage='ja-JP';targetLanguage='en-US';autoCheckUpdates=$false;translation=@{localEngine=$engine}}
$enabled = $false
foreach ($version in '0.15.0','0.16.0') {
    $core = if ($version -eq '0.15.0') { '0.2.7' } else { '0.3.3' }
    $base = Join-Path $coreRoot "sub1\production\$core\$machine"
    $engine.managedRuntime.modelPath = Join-Path $base "models\$($manifest.model.installDirectory)\$($manifest.model.artifact.fileName)"
    $engine.managedRuntime.executablePath = Join-Path $base "runtime\$($runtime.installDirectory)\llama-server.exe"
    $script:readyCalled = $false
    $script:sampleCalled = $false
    $check = Test-InstalledProfile $version $core
    if (-not $check.translated) { throw 'Translation not verified.' }
}
if ($result.after.beforeReady.model -or -not $result.after.model.reused -or -not $result.after.runtime.reused) {
    throw 'Delayed model import was not verified.'
}
if ($processes.Count -ne 3 -or $processes[23] -ne 'core' -or $processes.ContainsKey(24)) {
    throw 'Expected both app Core workers and only the installed inference server.'
}
$script:missingArchive = $true
Assert-Rejected { Test-InstalledProfile $version $core } 'Asset could not be verified'
if ($result.stage -ne '0.16.0-runtime' -or -not $result.after.translated -or -not $result.after.model.reused) {
    throw 'Runtime failure lost independent evidence.'
}
$script:missingArchive = $false
$script:sampleFailed = $true
Assert-Rejected { Test-InstalledProfile $version $core } 'translation failed'
if (-not $result.after.runtime.reused -or $result.after.translated) { throw 'Missing asset evidence after failure.' }
$script:sampleFailed = $false
$enabled = $true
Assert-Rejected { Test-InstalledProfile $version $core } 'Statistics'
$enabled = $false
$fixture.sourceLanguage = 'en-US'
Assert-Rejected { Test-InstalledProfile $version $core } 'lost settings'
$fixture.sourceLanguage = 'ja-JP'
$engine.managedRuntime.modelPath = 'wrong'
Assert-Rejected { Test-InstalledProfile $version $core } 'register'
$page = 'http://tauri.localhost/wizard.html'
Assert-Rejected { Test-InstalledProfile $version $core } 'Setup reopened'
Write-Host 'Installed upgrade contract tests passed.'
