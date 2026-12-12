function Wait-Page([string]$Url = 'http://tauri.localhost/') {
    $deadline = (Get-Date).AddSeconds(90)
    do {
        try {
            Connect-AppWebView $Url
            if (Invoke-AppScript "document.readyState === 'complete'") { return }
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
    Wait-Page
    Wait-Check "localStorage.getItem('meowcal.setupAcknowledged') === 'true'"
    $result.setupCompleted = $true
}

function Get-AssetProof($Path, $Expected) {
    Assert-UpgradeDigest $Path "sha256:$($Expected.sha256)"
    $fileId = fsutil file queryfileid $Path
    if ($LASTEXITCODE -or $fileId -notmatch '0x[0-9a-fA-F]{16,32}') { throw 'File identity unavailable.' }
    return @{sha256=$Expected.sha256; id=$Matches[0]}
}

function Test-InstalledProfile([string]$Version,[string]$Core) {
    Wait-Check "window.__TAURI__.window.getCurrentWindow().isVisible()"
    Wait-Check "document.querySelector('meowcal-app')?.controller?.current().settingsRead === 'ready'"
    $pages = Invoke-RestMethod 'http://127.0.0.1:9241/json/list' -TimeoutSec 5
    if ($pages.url -contains 'http://tauri.localhost/wizard.html' -or
        -not (Invoke-AppScript "localStorage.getItem('meowcal.setupAcknowledged') === 'true'")) {
        throw 'Setup reopened or the completion marker was lost.'
    }
    $settings = Invoke-AppScript "window.__TAURI__.core.invoke('get_settings')"
    $appVersion = Invoke-AppScript "window.__TAURI__.app.getVersion()"
    $visiblePair = Invoke-AppScript @'
(()=>{
  const s=document.querySelector('meowcal-app').controller.current().settings;
  return s.sourceLanguage==='ja-JP' && s.targetLanguage==='en-US'
})()
'@
    if ($appVersion -ne $Version -or -not $visiblePair -or $settings.sourceLanguage -ne 'ja-JP' -or
        $settings.targetLanguage -ne 'en-US' -or $settings.translation.localEngine.cpuOnly -ne $true -or
        $settings.autoCheckUpdates -ne $false) { throw 'Unexpected app version or lost settings.' }
    $slot = Join-Path $coreRoot "sub1\production\$Core\$machine"
    $model = Join-Path $slot "models\$($manifest.model.installDirectory)\$($manifest.model.artifact.fileName)"
    $archive = Join-Path $slot "runtime\$($runtime.archive.fileName)"
    $server = Join-Path $slot "runtime\$($runtime.installDirectory)\llama-server.exe"
    $registered = $settings.translation.localEngine.managedRuntime
    if ($registered.modelPath -ne $model -or $registered.executablePath -ne $server) {
        throw 'The current Core did not register this profile.'
    }
    $proof = @{
        version=$appVersion; core=$Core; profile=$identifier; setupVisible=$false; cpuOnly=$true
        source=$settings.sourceLanguage; target=$settings.targetLanguage; autoCheckUpdates=$false
        model=Get-AssetProof $model $manifest.model.artifact
        runtime=Get-AssetProof $archive $runtime.archive
    }
    $result.stage = "$Version-translation"
    $ok = Invoke-AppScript @'
(async()=>{
  const invoke=window.__TAURI__.core.invoke;
  await invoke('wizard_start_service');
  const sourceText='\u304a\u306f\u3088\u3046\u3054\u3056\u3044\u307e\u3059\u3002';
  const r=await invoke('wizard_test_translation',{sourceText,sourceLanguage:'ja-JP',targetLanguage:'en-US'});
  return !!r.translatedText && r.translatedText!==sourceText;
})()
'@
    if (-not $ok) { throw 'Sample translation failed.' }
    $proof.translated = $true
    if ($Version -eq '0.16.0') {
        $usage = Invoke-AppScript "window.__TAURI__.core.invoke('usage_status',{prompt:false})"
        if ($usage.enabled -ne $false -or $usage.available -ne $false -or $usage.ask -ne $false) {
            throw 'Statistics must be unavailable and off on preflight builds.'
        }
        $proof.usage = $usage
        $processes[[int]$appPid] = 'app'
        foreach ($entry in @(@('meowcal-core','core',(Join-Path $install 'resources\core\meowcal-core.exe')),
                              @('llama-server','server',$server))) {
            $owned = @(Get-Process -Name $entry[0] | Where-Object Path -eq $entry[2])
            if ($owned.Count -ne 1) { throw 'Missing or ambiguous runtime process.' }
            $processes[[int]$owned[0].Id] = $entry[1]
        }
    }
    return $proof
}
