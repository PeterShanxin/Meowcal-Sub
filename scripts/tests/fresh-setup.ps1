function Confirm-FreshHome {
    Wait-Check "window.__TAURI__.window.getCurrentWindow().isVisible()"
    Wait-Check @'
(()=>{
  const app=document.querySelector('meowcal-app');
  const state=app?.controller?.current();
  const home=app?.querySelector('.home-content');
  return state?.screen==='home' && state.settingsRead==='ready' && !!home?.getClientRects().length &&
         localStorage.getItem('meowcal.setupAcknowledged')==='true';
})()
'@
}

function Test-StatisticsOff {
    $status = Invoke-AppScript "window.__TAURI__.core.invoke('usage_status',{prompt:false})"
    if ($status.enabled -ne $false -or $status.available -ne $false -or $status.ask -ne $false) {
        throw 'Preflight statistics must remain unavailable and off.'
    }
    return $true
}

function Confirm-EmptyProfile {
    Wait-Check "document.querySelector('meowcal-app')?.controller?.current().settingsRead === 'ready'"
    $empty = Invoke-AppScript @'
localStorage.getItem('meowcal.setupAcknowledged')===null &&
  !document.querySelector('meowcal-app').controller.current().settings.translation.localEngine.managedRuntime
'@
    if ($empty -ne $true) { throw 'Expected first Setup.' }
}

function Wait-Welcome {
    Wait-Page 'http://tauri.localhost/wizard.html'
    Wait-Check "document.querySelector('meowcal-setup')?.step==='welcome' && !!document.querySelector('.wizard-footer .primary-button:enabled')"
}

function Complete-FreshSetup {
    $result.stage = 'linked-welcome'
    Wait-Welcome
    $result.linkedWelcome = $true
    $wizard = "document.querySelector('meowcal-setup')"
    $button = "document.querySelector('.wizard-footer .primary-button:enabled')"
    $null = Invoke-AppScript "$button.click()"
    Wait-Check "$wizard.step==='languages' && !!$button"
    $null = Invoke-AppScript "$wizard.pickLanguage('source','en-US');$wizard.pickLanguage('target','zh-CN')"
    Wait-Check "$wizard.settings.sourceLanguage==='en-US' && $wizard.settings.targetLanguage==='zh-CN'"
    $null = Invoke-AppScript "$button.click()"
    $result.stage = 'model-terms'
    Wait-Check "$wizard.step==='downloads' && !!document.querySelector('.model-consent input:not(:checked)')"
    if ($env:UPGRADE_MODEL_TERMS -ne 'true') { throw 'Missing model license authorization.' }
    $null = Invoke-AppScript @'
(async()=>{
  window.__modelFallback=false;
  await window.__TAURI__.event.listen('wizard-output',event=>{
    if (event.payload?.line==='Model download trying another source.') window.__modelFallback=true;
  });
  document.querySelector('.model-consent input').click();
})()
'@
    Wait-Check "!!$button"
    Receive-PrimaryAttempts $listener $result.download
    if ($result.download.primaryRejected -or (Test-Path $modelPath) -or (Test-Path $mirrorPartial)) {
        throw 'Unexpected download before starting Setup.'
    }
    $result.stage = 'model-download'
    $null = Invoke-AppScript "$button.click()"
    $deadline = (Get-Date).AddMinutes(30)
    do {
        Receive-PrimaryAttempts $listener $result.download
        $part = [IO.FileInfo]::new($mirrorPartial)
        if ($part.Exists) {
            $result.download.mirrorBytesObserved = [Math]::Max([long]$result.download.mirrorBytesObserved, $part.Length)
        }
        $state = Invoke-AppScript @'
(()=>{
  const setup=document.querySelector('meowcal-setup');
  return {fallback:window.__modelFallback,done:setup.step==='ready',failed:!!setup.error,code:setup.supportCode}
})()
'@
        $result.download.fallback = $state.fallback -eq $true
        if ($state.failed -or (Get-Date) -gt $deadline) {
            if ($state.code -match '^ENGINE_[A-Z0-9_]{1,60}$') { $result.engineCode = $state.code }
            throw 'Setup did not finish.'
        }
        Start-Sleep -Milliseconds 300
    } until ($state.done)
    $result.stage = 'setup-sample'
    $result.sample = Invoke-AppScript @'
(()=>{
  const source=document.querySelector('.setup-sample small')?.textContent.trim()||'';
  const output=document.querySelector('.setup-sample span')?.textContent.trim()||'';
  const visible=!!document.querySelector('.setup-sample')?.getClientRects().length;
  return {sourceLength:source.length,outputLength:output.length,different:source!==output,visible};
})()
'@
    Wait-Check "!!$button"
    $null = Invoke-AppScript "$button.click()"
    $result.stage = 'home'
    Wait-Page
    Confirm-FreshHome
    $result.homeVisible = $true
    $result.usageOff = Test-StatisticsOff
}

function Test-FreshTranslation {
    $result.stage = 'translation'
    $result.sentence = Invoke-AppScript @'
(async()=>{
  await document.querySelector('meowcal-app').controller.engines.ready();
  const text='The train will leave in ten minutes.';
  const r=await window.__TAURI__.core.invoke('translate_once',{text,sourceLanguage:'en-US',targetLanguage:'zh-CN'});
  const output=r.translated.trim();
  return {local:r.backendUsed==='localEngine',translated:r.displayState==='translated',
          different:output!==text,outputLength:output.length,chinese:/\p{Script=Han}/u.test(output)};
})()
'@
}

function Assert-TranslationEvidence($Report) {
    $sample = $Report.sample
    $sentence = $Report.sentence
    if ($sample.visible -ne $true -or $sample.sourceLength -lt 1 -or $sample.outputLength -lt 1 -or $sample.different -ne $true -or
        $Report.homeVisible -ne $true -or $sentence.local -ne $true -or $sentence.translated -ne $true -or
        $sentence.different -ne $true -or $sentence.outputLength -lt 1 -or $sentence.chinese -ne $true) {
        throw 'Incomplete sample, Home or translation evidence.'
    }
}
