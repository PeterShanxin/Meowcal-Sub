$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. "$PSScriptRoot/upgrade-contract.ps1"
Assert-UpgradeHost
if ($env:UPGRADE_CHANNEL -ne 'direct' -or $env:UPGRADE_ARCH -ne 'x64' -or
    $env:GH_TOKEN -or $env:GITHUB_TOKEN) { throw 'Requires an isolated direct x64 test without repository credentials.' }
. "$PSScriptRoot/../benchmark-webview.ps1"
. "$PSScriptRoot/store-lifecycle-process.ps1"
. "$PSScriptRoot/upgrade-probe.ps1"
. "$PSScriptRoot/fresh-checks.ps1"
. "$PSScriptRoot/fresh-setup.ps1"

$root = Join-Path $env:RUNNER_TEMP 'upgrade493'
$output = $root
$store = $false
$install = Join-Path $root 'installed'
$executable = Join-Path $install 'meowcal-sub.exe'
$settingsDir = Join-Path $env:APPDATA 'com.meowcal.sub'
$cache = Join-Path $env:LOCALAPPDATA 'Meowcal\Core'
$slot = Join-Path $cache 'sub1\production\0.3.3\x86_64'
$manifest = Get-Content "$PSScriptRoot/../../core/config/engine-manifest.v1.json" -Raw | ConvertFrom-Json
$model = $manifest.model.artifact
$runtime = ($manifest.runtimes | Where-Object architecture -eq 'x86_64').archive
$modelPath = Join-Path $slot "models\$($manifest.model.installDirectory)\$($model.fileName)"
$archivePath = Join-Path $slot "runtime\$($runtime.fileName)"
$mirrorPartial = Get-MirrorPartial $modelPath $model
$policy = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$result = @{
    source=Get-Content "$root/source.json" -Raw | ConvertFrom-Json
    stage='isolation'; os=[Environment]::OSVersion.VersionString; webviews=@{}
    download=@{primaryRejected=0;otherRejected=0;mirrorBytesObserved=0L;fallback=$false}
    cleanup=$true;passed=$false
}

function Start-FreshApp {
    if ($script:launch) { $script:launch.Dispose() }
    $script:launch = Start-Process -FilePath $executable -Environment $network -PassThru -WindowStyle Hidden
    $script:appPid = $launch.Id
    $null = $launch.Handle
    Wait-Page
    if ($launch.Path -ne $executable -or
        (Invoke-AppScript "window.__TAURI__.app.getIdentifier()") -ne 'com.meowcal.sub' -or
        (Invoke-AppScript "window.__TAURI__.app.getVersion()") -ne '0.16.0') { throw 'Wrong installed application.' }
}

try {
    if ((Test-Path $settingsDir) -or (Test-Path $cache) -or (Test-Path "$env:LOCALAPPDATA\com.meowcal.sub") -or
        (Test-Path $install) -or (Get-Process meowcal-sub,meowcal-core,llama-server -ErrorAction SilentlyContinue) -or
        (Get-NetTCPConnection -LocalPort 9241 -ErrorAction SilentlyContinue)) { throw 'Expected an empty runner.' }
    $result.stage = 'install'
    Assert-UpgradeDigest "$root/new.exe" "sha256:$($result.source.candidateHash)"
    Invoke-Installer "$root/new.exe" "/S /D=$install"
    $installed = $true
    if (-not (Test-Path $policy)) { $null = New-Item $policy -Force }
    $null = New-ItemProperty $policy -Name 'meowcal-sub.exe' -Value '--remote-debugging-port=9241' -PropertyType String
    $policySet = $true
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $network = Get-TestNetwork $listener.LocalEndpoint.Port
    $result.stage = 'first-launch'
    Start-FreshApp
    Confirm-EmptyProfile
    $result.initialUsageOff = Test-StatisticsOff
    # Create the two real settings files through the app before accepting terms.
    $result.stage = 'create-settings'
    $null = Invoke-AppScript @'
(async()=>{
  const app=document.querySelector('meowcal-app').controller;
  await app.updatePreference('autoCheckUpdates',false);
  await app.setCpuOnly(true);
})()
'@
    Wait-Welcome
    $result.initialWelcome = $true
    Wait-Page
    Stop-TestApp -ExecutablePath $executable
    $result.stage = 'link-settings'
    $target = New-Item -ItemType Directory -Path "$root/redirected"
    $result.crossDrive = [IO.Path]::GetPathRoot($settingsDir) -ne [IO.Path]::GetPathRoot($target.FullName)
    $links = [Collections.Generic.List[object]]::new()
    New-LinkedProfile $settingsDir $target.FullName $links
    $result.stage = 'linked-first-launch'
    Start-FreshApp
    Confirm-EmptyProfile
    $result.linkedUsageOff = Test-StatisticsOff
    $original = Invoke-AppScript "window.__TAURI__.core.invoke('get_settings').then(s=>s.minimizeToTray)"
    $result.initialSettings = Test-LinkedProfile $links $original $false
    if ($original -isnot [bool] -or $result.initialSettings.Values -contains $false) { throw 'Unexpected initial settings.' }
    $result.stage = 'save-settings'
    $changed = Invoke-AppScript @'
(async()=>{
  const controller=document.querySelector('meowcal-app').controller;
  const before=controller.current().settings.minimizeToTray;
  await controller.updatePreference('minimizeToTray',!before);
  const after=await window.__TAURI__.core.invoke('get_settings');
  return {before,after:after.minimizeToTray};
})()
'@
    if ($changed.before -ne $original -or $changed.after -ne (-not $original)) { throw 'Setting did not change.' }
    $result.beforeDownload = Test-LinkedProfile $links $changed.after $false
    if ($result.beforeDownload.Values -contains $false) { throw 'Redirected configuration or backup mismatch.' }
    Complete-FreshSetup

    $result.stage = 'download-verification'
    foreach ($name in 'model','runtime') {
        $path = if ($name -eq 'model') { $modelPath } else { $archivePath }
        $expected = if ($name -eq 'model') { $model } else { $runtime }
        $proof = Get-AssetProof $path $expected
        $proof.sizeMatches = $proof.present -and (Get-Item -LiteralPath $path).Length -eq $expected.sizeBytes
        $result.download[$name] = $proof
    }
    # Collect independent translation and restart evidence before judging the
    # mirror observations. All proofs remain mandatory for a successful run.
    Test-FreshTranslation
    $result.stage = 'linked-after-setup'
    $result.settings = Test-LinkedProfile $links $changed.after $true
    if ($result.settings.Values -contains $false) { throw 'Setup lost the redirected save.' }
    Stop-TestApp -ExecutablePath $executable
    $result.stage = 'restart'
    Start-FreshApp
    Confirm-FreshHome
    $result.restartHome = $true
    $result.restartUsageOff = Test-StatisticsOff
    $result.reopened = Test-LinkedProfile $links $changed.after $true
    $result.stage = 'verify-mirror'
    Assert-MirrorDownload $result.download
    $result.stage = 'verify-results'
    Assert-TranslationEvidence $result
    if ($result.reopened.Values -contains $false) { throw 'Restart lost the redirected save.' }
    $result.passed = $true
    $result.stage = 'complete'
} catch {
    $result.failureLine = $_.InvocationInfo.ScriptLineNumber
    if ($_.InvocationInfo.ScriptName) { $result.failureScript = Split-Path $_.InvocationInfo.ScriptName -Leaf }
} finally {
    if ($appPid) { Invoke-Cleanup { Stop-TestApp -ExecutablePath $executable } }
    if ($launch) { $launch.Dispose() }
    if ($listener) { $listener.Stop() }
    if ($policySet) { Invoke-Cleanup { Remove-ItemProperty -LiteralPath $policy -Name 'meowcal-sub.exe' } }
    foreach ($link in $links) {
        Invoke-Cleanup {
            if ((Get-Item -LiteralPath $link.path).LinkTarget -ne $link.target) { throw 'Unexpected link.' }
            [IO.File]::Delete($link.path)
        }
    }
    if ($installed) {
        Invoke-Cleanup {
            Invoke-Installer "$install\uninstall.exe" '/S'
            $deadline = (Get-Date).AddSeconds(30)
            while (Test-Path -LiteralPath $executable) {
                if ((Get-Date) -gt $deadline) { throw 'Executable retained.' }
                Start-Sleep -Milliseconds 300
            }
        }
    }
    $result | ConvertTo-Json -Depth 8 | Set-Content "$env:RUNNER_TEMP/fresh-install-result.json" -Encoding utf8
}
if (-not $result.passed -or -not $result.cleanup) { throw "Fresh install validation failed at $($result.stage)." }
