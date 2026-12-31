# Disposable Windows hosted release smoke. No model download or license acceptance.
param([Parameter(Mandatory)][string]$CandidateDirectory)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$trusted = @('PeterShanxin','ianmeowmeow')
$architecture = $env:DRAFT_ARCH
$store = $env:DRAFT_CHANNEL -eq 'store'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -ne 'PeterShanxin/Meowcal-Sub' -or
    $env:GITHUB_EVENT_NAME -ne 'pull_request' -or $env:GITHUB_HEAD_REF -ne 'qa/v0200-draft-smoke' -or
    $env:GITHUB_ACTOR -notin $trusted -or $env:GITHUB_TRIGGERING_ACTOR -notin $trusted -or
    $env:MEOWCAL_USAGE_DISABLED -ne '1' -or $env:GH_TOKEN -or $env:GITHUB_TOKEN -or
    $architecture -notin @('x64','arm64') -or $env:DRAFT_CHANNEL -notin @('direct','store') -or
    [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne $architecture) {
    throw 'Requires trusted disposable native hosted runner, without credentials.'
}
. "$PSScriptRoot/../benchmark-webview.ps1"
. "$PSScriptRoot/store-lifecycle-process.ps1"
. "$PSScriptRoot/upgrade-probe.ps1"
$root = Join-Path $env:RUNNER_TEMP 'draft-v0200-qa'
$physicalCore = Join-Path $env:LOCALAPPDATA 'Meowcal\Core'
$identifier = if ($store) { 'com.meowcal.sub.store' } else { 'com.meowcal.sub' }
$install = Join-Path $root 'installed'
$policy = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$result = @{architecture=$architecture; channel=$env:DRAFT_CHANNEL; draftRun='53006610024'; draftSHA='0dd2cab98fb75b131be4fec6515475b5a8d1ebb3'; os=[Environment]::OSVersion.VersionString; stage='isolated'; webviews=@{}; passed=$false; cleanup=$true }
$output = $root
$policySet=$false
$cert=$null
$package=$null
$script:launch=$null
$script:appPid=$null
$script:executable=$null
$hashes = @{
    'direct-x64'=@('37530341b2405315798149bb13471800032a1b0c618e90126cdfc1d888bb8eb5','98dde965fb393a4aa7203d4de1b9ceae3e65754c60f6fd8266eb163c3ce6b494')
    'direct-arm64'=@('eec6b0259b748a04fc1d955b0f6cc7c950c5ba76f37650bebe83e24de12b4599','cfc7f8a860ec63cb7f809c9909fb595ff805de360cb4685a9e4d9fae9efd6c75')
    'store-x64'=@('61c98697b537e82eba0a3a14eb65413e0dd8ae9af0f5aa331663c4270dfd1f01','62cffda13553a0bdf555afd08d1e3acbd7db860bab1b55ab7da5efb0b1d69125')
    'store-arm64'=@('c32bf87b18d3643e3a3f29ec559d482c38c5451766f97ba86baeafc29a64ff37','1f51a98036386b8e8bb77a45f355261cf297843a3d2d4ec969c98f148b1acb78')
}
function Assert-Hash($Path,$Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Expected) {
        throw 'Original installer digest mismatch.'
    }
}
function Start-AndInspect([string]$Version) {
    $script:executable = Join-Path $install 'meowcal-sub.exe'
    if ($store) {
        $script:appPid = [Activation]::Launch($package.PackageFamilyName+'!App')
        $script:launch = Get-Process -Id $script:appPid
    } else {
        $script:launch = Start-Process -FilePath $executable -PassThru -WindowStyle Hidden
        $script:appPid = $script:launch.Id
    }
    $null=$script:launch.Handle
    Wait-Page
    if ($script:launch.Path -ne $script:executable -or
        (Invoke-AppScript "window.__TAURI__.app.getIdentifier()") -ne $identifier -or
        (Invoke-AppScript "window.__TAURI__.app.getVersion()") -ne $Version) {
        throw 'Unexpected installed app or profile.'
    }
    Wait-Check "document.querySelector('meowcal-app')?.controller?.current().settingsRead === 'ready'"
}
function Stop-OwnedApp {
    Stop-TestApp -ExecutablePath $script:executable
    $script:launch.Dispose()
    $script:launch=$null
}
function Install-TestStore($File) {
    $parameters=@{Path=$File}
    $framework=Get-AppxPackage Microsoft.VCLibs.140.00.UWPDesktop | Where-Object {
        $_.Architecture -eq $architecture -and [version]$_.Version -ge [version]'14.0.33728.0'
    }
    if (-not $framework) { $parameters.DependencyPath=Join-Path $root 'vclibs.appx' }
    Add-AppxPackage @parameters
    $script:package = Get-AppxPackage MeowcalSub.StoreCITest
    if (-not $script:package) { throw 'Disposable Store package not installed.' }
    $script:install=$script:package.InstallLocation
}
if ((Test-Path $root) -or (Test-Path "$env:APPDATA\$identifier") -or
    (Test-Path "$env:LOCALAPPDATA\$identifier") -or (Test-Path $physicalCore) -or
    (Get-Process meowcal-sub,meowcal-core,llama-server -ErrorAction SilentlyContinue) -or
    (Get-NetTCPConnection -LocalPort 9241 -ErrorAction SilentlyContinue) -or
    (Get-AppxPackage MeowcalSub.StoreCITest)) { throw 'Expected a clean disposable runner.' }
$null=New-Item -ItemType Directory -Path $root
try {
    $result.stage='exact-source-assets'
    $ext=if($store){'msix'}else{'exe'}
    $oldName=if($store){"MeowcalSub-1.0.18.0-$architecture-Release.msix"}else{"Meowcal.Sub_0.19.0_$architecture-setup.exe"}
    $pattern=if($store){"^MeowcalSub-1\.0\.19\.0-$architecture-Release\.msix$"}else{"^Meowcal[. ]Sub_0\.20\.0_$architecture-setup\.exe$"}
    $newFiles=@(Get-ChildItem -LiteralPath $CandidateDirectory -Recurse -File|Where-Object Name -Match $pattern)
    if($newFiles.Count -ne 1){throw 'Expected exactly one draft installer.'}
    $old=Join-Path $root "old.$ext";$new=Join-Path $root "new.$ext"
    Invoke-WebRequest "https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.19.0/$oldName" -OutFile $old
    Copy-Item -LiteralPath $newFiles[0].FullName -Destination $new
    $expected=$hashes["$($env:DRAFT_CHANNEL)-$architecture"]
    Assert-Hash $old $expected[0]; Assert-Hash $new $expected[1]
    $result.baselineSha256=$expected[0];$result.candidateSha256=$expected[1]
    if($store) {
        $result.stage='unsigned-store-original-and-test-sign'
        Import-Module "$PSScriptRoot/../store-package.psm1" -Force
        $makeAppx=Get-StoreMakeAppx
        foreach($version in @('old','new')){
            $layout=Join-Path $root $version
            & $makeAppx unpack /p "$root/$version.msix" /d $layout | Out-Null
            if($LASTEXITCODE){throw 'Cannot unpack original Store artifact.'}
            $manifestPath=Join-Path $layout 'AppxManifest.xml'
            [xml]$manifest=Get-Content -LiteralPath $manifestPath -Raw
            $id=$manifest.Package.Identity
            $expectedVersion=if($version -eq 'old'){'1.0.18.0'}else{'1.0.19.0'}
            if($id.Name -ne 'ShanxinLi.MeowcalSub' -or $id.Publisher -ne 'CN=FCD37627-8F13-4157-933C-E729F9F08408' -or $id.Version -ne $expectedVersion -or $id.ProcessorArchitecture -ne $architecture){throw 'Unexpected original identity or architecture.'}
            $appFile=@(Get-ChildItem -LiteralPath $layout -Recurse -File -Filter meowcal-sub.exe)
            if($appFile.Count -ne 1){throw 'Missing unique MSIX app binary.'}
            if($version -eq 'new'){$result.originalAppSha256=(Get-FileHash -LiteralPath $appFile[0].FullName).Hash}
            # Only the disposable package name/publisher changes. The original files remain untouched.
            $id.Name='MeowcalSub.StoreCITest';$id.Publisher='CN=Meowcal Sub CI Validation'
            $manifest.Save($manifestPath)
            $destination=if($version -eq 'old'){'initial.msix'}else{'upgrade.msix'}
            & $makeAppx pack /d $layout /p "$root/$destination" | Out-Null
            if($LASTEXITCODE){throw 'Cannot repack test identity.'}
        }
        & "$PSScriptRoot/sign-store-fixtures.ps1" -OutputDirectory $root -Architecture $architecture
        $cert=Import-Certificate -FilePath "$root/local-test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople
    }
    # Only a clean disposable test runner gets the temporary loopback WebView policy.
    if (-not (Test-Path $policy)) {$null=New-Item $policy -Force}
    if ((Get-Item -LiteralPath $policy).GetValueNames() -contains '*') {throw 'Existing WebView policy; refuse overwrite.'}
    $null=New-ItemProperty $policy -Name '*' -Value '--remote-debugging-port=9241' -PropertyType String
    $policySet=$true

    $result.stage='baseline-install'
    if($store) {Install-TestStore "$root/initial.msix";if($package.Version -ne '1.0.18.0'){throw 'Incorrect initial MSIX.'};$family=$package.PackageFamilyName}
    else {Invoke-Installer $old "/S /D=$install"}
    Start-AndInspect '0.19.0'
    $result.stage='baseline-settings'
    $null=Invoke-AppScript @'
(async()=>{const settings=await window.__TAURI__.core.invoke('get_settings');
settings.autoCheckUpdates=false; settings.translation.localEngine.cpuOnly=true;
settings.sourceLanguage='ja-JP'; settings.targetLanguage='en-US';
await window.__TAURI__.core.invoke('save_settings',{settings});})()
'@
    Wait-Check "(async()=>{const s=await window.__TAURI__.core.invoke('get_settings');return s.sourceLanguage==='ja-JP' && s.targetLanguage==='en-US' && s.autoCheckUpdates===false && s.translation.localEngine.cpuOnly===true})()"
    Stop-OwnedApp
    $result.stage='in-place-upgrade'
    if($store){
        Install-TestStore "$root/upgrade.msix"
        if($package.PackageFamilyName -ne $family -or $package.Version -ne '1.0.19.0'){throw 'Incorrect in-place MSIX upgrade.'}
    } else {Invoke-Installer $new "/S /D=$install"}
    Start-AndInspect '0.20.0'
    $result.stage='candidate-identity-and-settings'
    if($store -and (Get-FileHash -LiteralPath $script:executable).Hash -ne $result.originalAppSha256){throw 'Installed candidate binary differs from original draft MSIX.'}
    Wait-Check "(async()=>{const s=await window.__TAURI__.core.invoke('get_settings');return s.sourceLanguage==='ja-JP' && s.targetLanguage==='en-US' && s.autoCheckUpdates===false && s.translation.localEngine.cpuOnly===true})()"
    $result.version='0.20.0';$result.settingsRetained=$true
    $core=@(Get-ChildItem -LiteralPath $install -Recurse -File -Filter meowcal-core.exe)
    if($core.Count -ne 1){throw 'Missing unique installed Core executable.'}
    $result.stage='candidate-core-metadata'
    $meta=Get-Content -LiteralPath (Join-Path $core[0].DirectoryName 'meowcal-core.json') -Raw|ConvertFrom-Json
    if($meta.coreVersion -ne '0.4.0' -or $meta.apiVersion -ne 1 -or $meta.architecture -ne $architecture){throw 'Installed Core metadata mismatch.'}
    Assert-Hash $core[0].FullName $meta.executableSha256
    $result.core=$meta.coreVersion
    if($store){
        # Launching a Store executable directly outside its package activation does
        # not supply the package framework context. Exercise the real running App's
        # Core status request instead (the consumer enforces its pinned handshake).
        $result.stage='candidate-store-owned-core'
        Wait-Check "(async()=>{const s=await window.__TAURI__.core.invoke('get_engine_status');return s.phase==='notInstalled' && s.serviceRunning===false})()"
        # App get_engine_status requires status IPC and the compiled Core pin.
        # Package-managed child paths may not be reported via Get-Process.Path.
        $coreProcesses=@(Get-CimInstance Win32_Process -Filter "Name='meowcal-core.exe'")
        $result.realPackageCoreStatus='notInstalled'
        $result.coreProcessCount=$coreProcesses.Count
        $result.corePathObserved=@($coreProcesses|Where-Object {$_.ExecutablePath -eq $core[0].FullName}).Count
        $result.coreParentObserved=@($coreProcesses|Where-Object {$_.ParentProcessId -eq $script:appPid}).Count
        $result.stage='candidate-store-runtime-file-pins'
        $runtimeId=if($architecture -eq 'arm64'){'llama-b10155-opencl-adreno-arm64'}else{'llama-b10155-vulkan-x64'}
        $pins=Get-Content -LiteralPath "$PSScriptRoot/../../core/config/packaged-runtimes.v1.json" -Raw | ConvertFrom-Json
        $runtime=Join-Path $core[0].DirectoryName "runtime/$runtimeId"
        $members=@($pins.$runtimeId)
        if(-not $members.Count -or -not (Test-Path -LiteralPath $runtime -PathType Container)){throw 'Packaged runtime missing.'}
        $actual=@(Get-ChildItem -LiteralPath $runtime -File -Recurse)
        if($actual.Count -ne $members.Count){throw 'Packaged runtime member count mismatch.'}
        foreach($member in $members){
            $file=Get-Item -LiteralPath (Join-Path $runtime $member.name)
            if($file.Length -ne $member.sizeBytes){throw 'Packaged runtime size mismatch.'}
            Assert-Hash $file.FullName $member.sha256
        }
        # Outside the package activation, supply the same registered desktop
        # framework DLL directory that app_profile::store_child_path passes to Core.
        $result.stage='candidate-store-exact-core-explicit-framework'
        $frameworks=@(Get-AppxPackage Microsoft.VCLibs.140.00.UWPDesktop | Where-Object {
            $_.Architecture -eq $architecture -and [version]$_.Version -ge [version]'14.0.33728.0'
        } | Sort-Object {[version]$_.Version} -Descending)
        if(-not $frameworks.Count){throw 'Registered package framework missing.'}
        $framework=$frameworks[0]
        $deps=@($frameworks | Where-Object {$package.Dependencies -contains $_.PackageFullName})
        if($deps.Count){$framework=$deps[0]}
        $priorPath=$env:PATH
        try {
            $env:PATH=$framework.InstallLocation+';'+$priorPath
            $handshake=& $core[0].FullName --version-json|ConvertFrom-Json
            if($LASTEXITCODE -ne 0 -or $handshake.version -ne '0.4.0' -or $handshake.api -ne 1 -or $handshake.packagedRuntime -ne $runtimeId){throw 'Explicit framework Core handshake mismatch.'}
        }finally{$env:PATH=$priorPath}
        $result.packagedRuntime=$runtimeId;$result.runtimePinnedFiles=$members.Count;$result.frameworkProbe=$true
    }else{
        $result.stage='candidate-direct-core-handshake'
        $handshake=& $core[0].FullName --version-json|ConvertFrom-Json
        if($LASTEXITCODE -ne 0 -or $handshake.version -ne '0.4.0' -or $handshake.api -ne 1){throw 'Installed direct Core handshake mismatch.'}
        $result.packagedRuntime=[bool]$handshake.packagedRuntime
    }
    Stop-OwnedApp
    $result.stage='candidate-restart'
    Start-AndInspect '0.20.0'
    Wait-Check "(async()=>{const s=await window.__TAURI__.core.invoke('get_settings');return s.sourceLanguage==='ja-JP' && s.targetLanguage==='en-US'})()"
    Stop-OwnedApp
    $result.restart=$true;$result.stage='complete';$result.passed=$true
} catch {
    $result.failureLine=$_.InvocationInfo.ScriptLineNumber
    $result.failureScript=if($_.InvocationInfo.ScriptName){Split-Path $_.InvocationInfo.ScriptName -Leaf}else{''}
    Write-Host "Draft smoke failed during $($result.stage) at line $($result.failureLine)."
} finally {
    if($script:appPid){Invoke-Cleanup {Stop-TestApp -ExecutablePath $script:executable}}
    if($script:launch){$script:launch.Dispose()}
    if($store){
        if($package){Invoke-Cleanup {Remove-AppxPackage $package.PackageFullName}}
        if($cert){Invoke-Cleanup {Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)"}}
    }elseif(Test-Path "$install/uninstall.exe"){Invoke-Cleanup {Invoke-Installer "$install/uninstall.exe" '/S'}}
    if($policySet){Invoke-Cleanup {
        $key=[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($policy.Substring(6),$true)
        try{$key.DeleteValue('*')}finally{$key.Dispose()}
    }}
    $result | ConvertTo-Json -Depth 6 | Set-Content "$env:RUNNER_TEMP/draft-v0200-result.json" -Encoding utf8
}
if(-not $result.passed -or -not $result.cleanup){throw "Draft artifact smoke failed at $($result.stage)."}
