# Windows PowerShell supplies the native Appx cmdlets on both images.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. "$PSScriptRoot/upgrade-contract.ps1"
Assert-UpgradeHost
if ($env:GH_TOKEN -or $env:GITHUB_TOKEN) { throw 'Never run installers with repository credentials.' }
. "$PSScriptRoot/../benchmark-webview.ps1"
. "$PSScriptRoot/store-lifecycle-process.ps1"
. "$PSScriptRoot/upgrade-traffic.ps1"
. "$PSScriptRoot/upgrade-probe.ps1"

$root = Join-Path $env:RUNNER_TEMP 'upgrade493'
$output = $root
$store = $env:UPGRADE_CHANNEL -eq 'store'
$machine = if ($env:UPGRADE_ARCH -eq 'arm64') { 'aarch64' } else { 'x86_64' }
$manifest = Get-Content "$PSScriptRoot/../../core/config/engine-manifest.v1.json" -Raw | ConvertFrom-Json
$runtime = $manifest.runtimes | Where-Object architecture -eq $machine
$identifier = if ($store) { 'com.meowcal.sub.store' } else { 'com.meowcal.sub' }
$processes = @{}
$policy = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$install = Join-Path $root 'installed'
$coreRoot = Join-Path $env:LOCALAPPDATA 'Meowcal\Core'
$result = @{
    source=Get-Content "$root/source.json" -Raw | ConvertFrom-Json
    stage='isolation'; webviews=@{}; os=[Environment]::OSVersion.VersionString; passed=$false; cleanup=$true
}

function Invoke-Installer($File, $Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -WindowStyle Hidden -PassThru
    if (-not $process.WaitForExit(180000)) { throw 'Installer timed out.' }
    if ($process.ExitCode -ne 0) { throw 'Installer failed.' }
}

function Start-InstalledApp {
    if ($script:launch) { $script:launch.Dispose() }
    $script:executable = Join-Path $install 'meowcal-sub.exe'
    if ($store) {
        $script:appPid = [Activation]::Launch($package.PackageFamilyName+'!App')
        $script:launch = Get-Process -Id $appPid
    } else {
        $script:launch = Start-Process -FilePath $executable -PassThru -WindowStyle Hidden
        $script:appPid = $launch.Id
    }
    $null = $launch.Handle
    if ($recording) { $processes[[int]$appPid] = 'app' }
    Wait-Page
    if ($launch.Path -ne $executable -or (Invoke-AppScript "window.__TAURI__.app.getIdentifier()") -ne $identifier) {
        throw 'Wrong installation or application profile.'
    }
}

function Invoke-Cleanup([scriptblock]$Action) {
    try { & $Action } catch { $result.cleanup = $false }
}

try {
    if ((Test-Path "$env:APPDATA\$identifier") -or (Test-Path "$env:LOCALAPPDATA\$identifier") -or
        (Test-Path $coreRoot) -or (Test-Path $install) -or
        (Get-Process meowcal-sub,meowcal-core,llama-server -ErrorAction SilentlyContinue) -or
        (Get-NetTCPConnection -LocalPort 9241 -ErrorAction SilentlyContinue)) { throw 'Expected an empty runner.' }
    # Use the same WebView2 policy as the hosted direct/Store coexistence check.
    if (-not (Test-Path $policy)) { $null = New-Item $policy -Force }
    $null = New-ItemProperty $policy -Name '*' -Value '--remote-debugging-port=9241' -PropertyType String
    $policySet = $true
    $result.stage = 'old-install'
    if ($store) {
        if (Get-AppxPackage MeowcalSub.StoreCITest) { throw 'Unexpected test registration.' }
        $cert = Import-Certificate -FilePath "$root/local-test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople
        $parameters = @{Path="$root/initial.msix"}
        $framework = Get-AppxPackage Microsoft.VCLibs.140.00.UWPDesktop | Where-Object {
            $_.Architecture -eq $env:UPGRADE_ARCH -and [version]$_.Version -ge [version]'14.0.33728.0'
        }
        if (-not $framework) { $parameters.DependencyPath = "$root/vclibs.appx" }
        Add-AppxPackage @parameters
        $package = Get-AppxPackage MeowcalSub.StoreCITest
        if ($package.Version -ne '1.0.11.0') { throw 'Incorrect MSIX baseline.' }
        $family = $package.PackageFamilyName
        $coreRoot = Join-Path $env:LOCALAPPDATA "Packages\$family\LocalCache\$identifier\Core"
        if (Test-Path $coreRoot) { throw 'Unexpected Store cache.' }
        $install = $package.InstallLocation
        $result.oldMsix = $package.Version
    } else {
        Invoke-Installer "$root/old.exe" "/S /D=$install"
    }
    $result.stage = 'old-start'
    Start-InstalledApp
    Complete-OldSetup
    Stop-TestApp -ExecutablePath $executable

    $result.stage = 'old-restart'
    Start-InstalledApp
    $null = Test-InstalledProfile '0.15.0' '0.2.7'
    $result.stage = 'old-stop'
    Stop-TestApp -ExecutablePath $executable
    if (Test-Path "$coreRoot\sub1\production\0.3.3") { throw 'Candidate cache already present.' }

    $result.stage = 'upgrade'
    Start-UpgradeTrace
    $result.traceStarted = $true
    if ($store) {
        Add-AppxPackage -Path "$root/upgrade.msix"
        $package = Get-AppxPackage MeowcalSub.StoreCITest
        if ($package.PackageFamilyName -ne $family -or [version]$package.Version -le [version]'1.0.11.0') {
            throw 'Expected an in-place Store upgrade.'
        }
        $install = $package.InstallLocation
        $result.newMsix = $package.Version
    } else {
        Invoke-Installer "$root/new.exe" "/S /D=$install"
    }
    $result.stage = 'candidate-start'
    Start-InstalledApp
    $null = Test-InstalledProfile '0.16.0' '0.3.3'
    $result.stage = 'candidate-stop'
    Stop-TestApp -ExecutablePath $executable
    $result.stage = 'network'
    Stop-UpgradeTrace
    $result.traceStopped = $true
    $result.traffic = Get-UpgradeTraffic $processes
    Assert-UpgradeTraffic $result.traffic
    $result.stage = 'reuse'
    if (-not $result.after.model.reused -or -not $result.after.runtime.reused) {
        throw 'Expected the original files on NTFS.'
    }
    $result.stage = 'complete'
    $result.passed = $true
} catch {
    # Never emit a WebView response, URL, trace, app log or settings dump.
    $result.failureLine = $_.InvocationInfo.ScriptLineNumber
    if ($_.InvocationInfo.ScriptName) { $result.failureScript = Split-Path $_.InvocationInfo.ScriptName -Leaf }
} finally {
    if ($appPid) { Invoke-Cleanup { Stop-TestApp -ExecutablePath $executable } }
    if ($launch) { $launch.Dispose() }
    Invoke-Cleanup {
        Stop-UpgradeTrace
        if ($result.traceStarted) { $result.traceStopped = $true }
    }
    if ($tracePath -and -not $result.traffic -and $processes.Count) {
        try { $result.traffic = Get-UpgradeTraffic $processes }
        catch { $result.recordingError = $true }
    }
    if ($store) {
        if ($package) { Invoke-Cleanup { Remove-AppxPackage $package.PackageFullName } }
        if ($cert) { Invoke-Cleanup { Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)" } }
    } elseif ($executable -and (Test-Path "$install\uninstall.exe")) {
        Invoke-Cleanup { Invoke-Installer "$install\uninstall.exe" '/S' }
    }
    if ($policySet) { Invoke-Cleanup {
        $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($policy.Substring(6), $true)
        try { $key.DeleteValue('*') } finally { $key.Dispose() }
    } }
    $result | ConvertTo-Json -Depth 8 | Set-Content "$env:RUNNER_TEMP/upgrade493-result.json" -Encoding utf8
}

if (-not $result.passed -or -not $result.cleanup) { throw "Upgrade validation failed at $($result.stage)." }
