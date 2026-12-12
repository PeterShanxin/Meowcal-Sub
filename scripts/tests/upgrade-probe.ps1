function Wait-Page([string]$Url = 'http://tauri.localhost/') {
    $deadline = (Get-Date).AddSeconds(90)
    $state = @{processAlive=$true; listening=$false; mainCount=0; setupCount=0; connected=$false}
    $result.webviews[$result.stage] = $state
    do {
        $state.processAlive = -not $script:launch.HasExited
        if (-not $state.processAlive) { throw 'Application exited during startup.' }
        try {
            $listeners = @(Get-NetTCPConnection -LocalPort 9241 -State Listen -ErrorAction SilentlyContinue)
            $state.listening = $listeners.Count -gt 0
            if ($state.listening) {
                $pages = Invoke-RestMethod 'http://127.0.0.1:9241/json/list' -TimeoutSec 5
                $state.mainCount = @($pages | Where-Object url -eq 'http://tauri.localhost/').Count
                $state.setupCount = @($pages | Where-Object url -eq 'http://tauri.localhost/wizard.html').Count
                if (-not $store) {
                    Assert-BenchmarkEndpoint $script:launch
                    $state.ownerVerified = $true
                }
                Connect-AppWebView $Url
                if (Invoke-AppScript "document.readyState === 'complete'") {
                    $state.connected = $true
                    return
                }
            }
        } catch { }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    throw 'WebView did not initialize.'
}

function Wait-Check([string]$Expression, [int]$Seconds = 60) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        if (Invoke-AppScript $Expression) { return }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    throw 'Timed out waiting for the application.'
}

function Complete-OldSetup {
    $result.stage = 'old-profile'
    if ((Invoke-AppScript "window.__TAURI__.app.getVersion()") -ne '0.15.0') { throw 'Wrong baseline.' }
    Wait-Check "document.querySelector('meowcal-app')?.controller?.current().settingsRead === 'ready'"
    if (Invoke-AppScript "localStorage.getItem('meowcal.setupAcknowledged') !== null") { throw 'Existing setup.' }
    # Save through the old app's controller. A stale UI snapshot can undo a backend-only edit.
    $null = Invoke-AppScript @'
(async()=>{
  const app=document.querySelector('meowcal-app').controller;
  await app.updatePreference('autoCheckUpdates',false);
  await app.setCpuOnly(true);
  await app.setLanguage('source','ja-JP');
  await app.setLanguage('target','en-US');
})()
'@
    $result.stage = 'old-setup'
    Wait-Page 'http://tauri.localhost/wizard.html'
    Wait-Check "!!document.querySelector('meowcal-setup .wizard-footer .primary-button:enabled')"
    $next = "document.querySelector('meowcal-setup .wizard-footer .primary-button:enabled')"
    $null = Invoke-AppScript "$next.click()"
    Wait-Check "!!document.querySelector('.model-consent input:not(:checked)')"
    if ($env:UPGRADE_MODEL_TERMS -ne 'true') { throw 'Missing model license authorization.' }
    $null = Invoke-AppScript "document.querySelector('.model-consent input').click()"
    Wait-Check "!!$next"
    $null = Invoke-AppScript "$next.click()"
    $result.stage = 'old-download-and-translation'
    $deadline = (Get-Date).AddMinutes(22)
    do {
        Start-Sleep -Seconds 4
        $state = Invoke-AppScript @'
(()=>{
  const wizard=document.querySelector('meowcal-setup');
  return {done:wizard.step===4 && !!wizard.sample,failed:!!wizard.error,code:wizard.supportCode}
})()
'@
        if ($state.failed -or (Get-Date) -gt $deadline) {
            if ($state.code -match '^ENGINE_[A-Z0-9_]{1,60}$') { $result.engineCode = $state.code }
            throw 'The old installer could not prepare and translate.'
        }
    } until ($state.done)
    $null = Invoke-AppScript "$next.click()"
    $result.stage = 'old-home'
    Wait-Page
    Wait-Check "localStorage.getItem('meowcal.setupAcknowledged') === 'true'"
    $result.setupCompleted = $true
}

function Get-AssetProof($Path, $Expected) {
    $proof = @{present=$false; verified=$false; identified=$false}
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $proof }
    $proof.present = $true
    try {
        Assert-UpgradeDigest $Path "sha256:$($Expected.sha256)"
        $proof.verified = $true
        $proof.sha256 = $Expected.sha256
    } catch { }
    try {
        $fileId = fsutil file queryfileid $Path
        if (-not $LASTEXITCODE -and $fileId -match '0x[0-9a-fA-F]{16,32}') {
            $proof.id = $Matches[0]
            $proof.identified = $true
        }
    } catch { }
    return $proof
}

function Test-InstalledProfile([string]$Version,[string]$Core) {
    $proof = @{}
    $candidate = $Version -eq '0.16.0'
    if ($candidate) { $result.after = $proof } else { $result.before = $proof }
    $result.stage = "$Version-home"
    Wait-Check "window.__TAURI__.window.getCurrentWindow().isVisible()"
    Wait-Check "document.querySelector('meowcal-app')?.controller?.current().settingsRead === 'ready'"
    $pages = Invoke-RestMethod 'http://127.0.0.1:9241/json/list' -TimeoutSec 5
    $proof.setupVisible = $pages.url -contains 'http://tauri.localhost/wizard.html'
    $proof.setupAcknowledged = Invoke-AppScript "localStorage.getItem('meowcal.setupAcknowledged') === 'true'"
    if ($proof.setupVisible -or -not $proof.setupAcknowledged) { throw 'Setup reopened or completion was lost.' }
    $result.stage = "$Version-settings"
    $settings = Invoke-AppScript "window.__TAURI__.core.invoke('get_settings')"
    $appVersion = Invoke-AppScript "window.__TAURI__.app.getVersion()"
    $visiblePair = Invoke-AppScript @'
(()=>{
  const s=document.querySelector('meowcal-app').controller.current().settings;
  return s.sourceLanguage==='ja-JP' && s.targetLanguage==='en-US'
})()
'@
    $proof.checks = @{
        version=$appVersion -eq $Version
        visiblePair=$visiblePair -eq $true
        savedPair=$settings.sourceLanguage -eq 'ja-JP' -and $settings.targetLanguage -eq 'en-US'
        cpuOnly=$settings.translation.localEngine.cpuOnly -eq $true
        updatesOff=$settings.autoCheckUpdates -eq $false
    }
    if ($proof.checks.Values -contains $false) { throw 'Unexpected app version or lost settings.' }
    $proof.version = $appVersion
    $proof.profile = $identifier
    $proof.source = $settings.sourceLanguage
    $proof.target = $settings.targetLanguage
    $proof.cpuOnly = $true
    $proof.autoCheckUpdates = $false
    $result.stage = "$Version-registration"
    $slot = Join-Path $coreRoot "sub1\production\$Core\$machine"
    $model = Join-Path $slot "models\$($manifest.model.installDirectory)\$($manifest.model.artifact.fileName)"
    $archive = Join-Path $slot "runtime\$($runtime.archive.fileName)"
    $server = Join-Path $slot "runtime\$($runtime.installDirectory)\llama-server.exe"
    $registered = $settings.translation.localEngine.managedRuntime
    if ($registered.modelPath -ne $model -or $registered.executablePath -ne $server) {
        throw 'The current Core did not register this profile.'
    }
    $proof.core = $Core
    $proof.beforeReady = @{model=Test-Path -LiteralPath $model; runtime=Test-Path -LiteralPath $archive}
    if ($candidate) {
        $result.stage = "$Version-usage"
        $usage = Invoke-AppScript "window.__TAURI__.core.invoke('usage_status',{prompt:false})"
        $proof.usage = @{enabled=$usage.enabled;available=$usage.available;ask=$usage.ask}
        if ($usage.enabled -ne $false -or $usage.available -ne $false -or $usage.ask -ne $false) {
            throw 'Statistics must be unavailable and off on preflight builds.'
        }
    }

    # status registers the new paths when the old files are available offline.
    # Start's readiness call verifies and imports them. Allow its full 120 s budget.
    $result.stage = "$Version-ready"
    $null = Invoke-AppScript @'
(()=>{
  window.__upgradeReady='pending';
  document.querySelector('meowcal-app').controller.engines.ready().then(
    state=>{window.__upgradeReady=state.phase==='ready'?'ready':'failed'},
    ()=>{window.__upgradeReady='failed'}
  );
})()
'@
    Wait-Check "window.__upgradeReady !== 'pending'" 150
    $proof.ready = Invoke-AppScript "window.__upgradeReady === 'ready'"
    $proof.translated = $false
    if ($proof.ready) {
        $result.stage = "$Version-translation"
        try {
            $proof.translated = Invoke-AppScript @'
(async()=>{
  const sourceText='\u304a\u306f\u3088\u3046\u3054\u3056\u3044\u307e\u3059\u3002';
  const r=await window.__TAURI__.core.invoke('wizard_test_translation',{sourceText,sourceLanguage:'ja-JP',targetLanguage:'en-US'});
  return !!r.translatedText && r.translatedText!==sourceText;
})()
'@
        } catch { $proof.translationError = $true }
    }
    $result.stage = "$Version-model"
    $proof.model = Get-AssetProof $model $manifest.model.artifact
    $result.stage = "$Version-runtime"
    $proof.runtime = Get-AssetProof $archive $runtime.archive
    if ($candidate) {
        foreach ($asset in 'model','runtime') {
            $proof[$asset].reused = $proof[$asset].identified -and $proof[$asset].id -eq $result.before[$asset].id
        }
        $result.stage = "$Version-processes"
        $proof.workers = @{}
        foreach ($entry in @(@('meowcal-core','core',(Join-Path $install 'resources\core\meowcal-core.exe')),
                              @('llama-server','server',$server))) {
            $running = @(Get-Process -Name $entry[0] -ErrorAction SilentlyContinue)
            $owned = @($running | Where-Object Path -eq $entry[2])
            $proof.workers[$entry[1]] = $owned.Count
            foreach ($worker in $owned) { $processes[[int]$worker.Id] = $entry[1] }
        }
    }
    if (-not $proof.ready) { $result.stage = "$Version-ready"; throw 'Engine preparation failed.' }
    if (-not $proof.translated) { $result.stage = "$Version-translation"; throw 'Sample translation failed.' }
    foreach ($asset in 'model','runtime') {
        if (-not $proof[$asset].verified -or -not $proof[$asset].identified) {
            $result.stage = "$Version-$asset"
            throw 'Asset could not be verified.'
        }
    }
    # The OCR and translation transports can have separate Core processes.
    if ($candidate -and ($proof.workers.core -lt 1 -or $proof.workers.server -ne 1)) {
        throw 'Missing or ambiguous runtime process.'
    }
    return $proof
}
