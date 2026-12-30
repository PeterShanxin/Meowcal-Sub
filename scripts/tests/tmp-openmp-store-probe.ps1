# Temporary. Installs the test-signed Store package, translates with the engine
# inside it, and asks Windows which engine files the package signature covers.
# App Control stays in audit mode and only on the disposable hosted runner.
param([Parameter(Mandatory)][string]$InputDirectory)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Run this probe only on a disposable hosted runner.'
}
$output = Join-Path $env:RUNNER_TEMP 'openmp-probe'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$result = @{}
. (Join-Path $PSScriptRoot 'store-webview.ps1')
. (Join-Path $PSScriptRoot 'store-lifecycle-process.ps1')
$log = 'Microsoft-Windows-CodeIntegrity/Operational'
$cer = Join-Path $InputDirectory 'local-test.cer'
$webviewPolicy = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'

function Say([string]$Text) { Write-Host "PROBE $Text" }
function Get-Reported([datetime]$Since, [string]$Folder) {
    $names = foreach ($event in @(Get-WinEvent -FilterHashtable @{ LogName = $log; Id = 3076; StartTime = $Since } -ErrorAction SilentlyContinue)) {
        $file = ([xml]$event.ToXml()).Event.EventData.Data | Where-Object Name -eq 'File Name' | ForEach-Object '#text'
        if ("$file" -like "*\$Folder\*") { Split-Path $file -Leaf }
    }
    @($names | Sort-Object -Unique)
}
function Add-AuditPolicy([string]$Name, [bool]$TrustTestSigner) {
    $xml = Join-Path $output "$Name.xml"
    $example = "$env:windir\schemas\CodeIntegrity\ExamplePolicies\SmartAppControl.xml"
    Copy-Item -LiteralPath $example -Destination $xml
    [xml]$document = Get-Content -LiteralPath $xml -Raw
    $rules = $document.SiPolicy['Rules']
    @($rules.ChildNodes) | Where-Object { $_.Option -eq 'Enabled:Conditional Windows Lockdown Policy' } |
        ForEach-Object { [void]$rules.RemoveChild($_) }
    $document.Save($xml)
    Set-RuleOption -FilePath $xml -Option 14 -Delete
    Set-RuleOption -FilePath $xml -Option 3
    if ($TrustTestSigner) { Add-SignerRule -FilePath $xml -CertificatePath $cer -User }
    Set-CIPolicyIdInfo -FilePath $xml -PolicyName "Probe$Name" -ResetPolicyID | Out-Null
    [xml]$document = Get-Content -LiteralPath $xml -Raw
    $id = $document.SiPolicy.PolicyID
    $binary = Join-Path $output "$id.cip"
    ConvertFrom-CIPolicy -XmlFilePath $xml -BinaryFilePath $binary | Out-Null
    $answer = citool.exe --update-policy $binary -json
    Say "$Name policy loaded: $($answer -join '')"
    Start-Sleep -Seconds 5
    return $id
}
function Start-App {
    $script:appPid = [Activation]::Launch($script:package.PackageFamilyName + '!App')
    $deadline = (Get-Date).AddSeconds(60)
    do { try { Connect-AppWebView; break } catch { if ((Get-Date) -gt $deadline) { throw }; Start-Sleep 2 } } while ($true)
}
function Test-Translation([string]$Name, [string]$Text) {
    $sample = Invoke-AppScript "(async()=>{await window.__TAURI__.core.invoke('wizard_start_service');return await window.__TAURI__.core.invoke('wizard_test_translation',{sourceText:'$Text',sourceLanguage:'en-US',targetLanguage:'zh-CN'})})()"
    Say "$Name translation: $($sample.translatedText.Length) characters in $($sample.latencyMs) ms, Chinese=$($sample.translatedText -match '[\u4e00-\u9fff]')"
    $engines = @(Get-Process -Name llama-server -ErrorAction SilentlyContinue)
    if (-not $engines.Count) { throw 'No engine process.' }
    foreach ($engine in $engines) {
        Say "$Name engine: $($engine.Path)"
        if (-not $engine.Path.StartsWith($runtime + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'The engine ran outside the package.' }
        foreach ($module in $engine.Modules | Where-Object { $_.ModuleName -match '^(libomp|vcomp|ggml|llama|mtmd)' }) { Say "$Name module: $($module.FileName)" }
    }
}

$policies = @()
try {
    wevtutil.exe sl $log /ms:104857600
    New-Item $webviewPolicy -Force | Out-Null
    New-ItemProperty $webviewPolicy -Name '*' -Value '--remote-debugging-port=9241' -PropertyType String -Force | Out-Null
    $script:thumbprint = (Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople).Thumbprint
    $install = @{ Path = (Join-Path $InputDirectory 'initial.msix') }
    if (-not (Get-AppxPackage Microsoft.VCLibs.140.00.UWPDesktop | Where-Object { $_.Architecture -eq $env:PROCESSOR_ARCHITECTURE -or ($_.Architecture -eq 'X64' -and $env:PROCESSOR_ARCHITECTURE -eq 'AMD64') } | Where-Object { [version]$_.Version -ge [version]'14.0.33728.0' })) {
        $install.DependencyPath = Join-Path $InputDirectory 'vclibs.appx'
    }
    Add-AppxPackage @install
    $script:package = Get-AppxPackage -Name MeowcalSub.StoreCITest
    Say "Windows $([Environment]::OSVersion.Version) $env:PROCESSOR_ARCHITECTURE; package signature kind $($script:package.SignatureKind)"
    $folder = Split-Path $script:package.InstallLocation -Leaf
    $core = Join-Path $script:package.InstallLocation 'resources\core'
    $runtime = (Get-ChildItem -LiteralPath (Join-Path $core 'runtime') -Directory | Select-Object -First 1).FullName
    $files = @(Get-ChildItem -LiteralPath $runtime -File)
    Say "engine files in the package: $($files.Count)"

    # Every program file must be in the catalog that the package signature covers.
    $catalog = Join-Path $script:package.InstallLocation 'AppxMetadata\CodeIntegrity.cat'
    $hasCatalog = Test-Path -LiteralPath $catalog
    Say "package catalog present: $hasCatalog"
    if ($hasCatalog) {
        $hex = [BitConverter]::ToString([IO.File]::ReadAllBytes($catalog)).Replace('-', '')
        foreach ($file in @($files | Where-Object Extension -in '.dll', '.exe') + @(Get-Item -LiteralPath (Join-Path $core 'meowcal-core.exe'))) {
            $hash = "$((Get-AppLockerFileInformation -Path $file.FullName).Hash.HashDataString)" -replace '^0x', ''
            Say "catalog $($file.Name): listed=$($hash -and $hex.Contains($hash)) own signature=$((Get-AuthenticodeSignature -LiteralPath $file.FullName).Status)"
        }
    }

    # Control first: the same files copied out have no package signature.
    $outside = Join-Path $output 'outside-engine'
    Copy-Item -LiteralPath $runtime -Destination $outside -Recurse
    $policies += Add-AuditPolicy 'TrustTestSigner' $true
    $since = Get-Date
    cmd.exe /c "`"$outside\llama-server.exe`" --list-devices > `"$output\outside.txt`" 2>&1"
    Say "outside copy exit code: $LASTEXITCODE"
    Start-Sleep -Seconds 5
    Say "outside copy, would be blocked: $((Get-Reported $since 'outside-engine') -join ', ')"

    $since = Get-Date
    Start-App
    $null = Invoke-AppScript "(async()=>{const s=await window.__TAURI__.core.invoke('get_settings');s.translation.localEngine.cpuOnly=true;s.sourceLanguage='en-US';s.targetLanguage='zh-CN';await window.__TAURI__.core.invoke('save_settings',{settings:s});return true})()"
    $null = Invoke-AppScript "window.__install={done:false};window.__TAURI__.core.invoke('wizard_install_engine').then(()=>window.__install={done:true}).catch(e=>window.__install={done:true,error:String(e)});'started'"
    $deadline = (Get-Date).AddMinutes(20)
    do {
        Start-Sleep 5
        $state = Invoke-AppScript 'window.__install'
        if ((Get-Date) -gt $deadline) { throw 'Setup exceeded 20 minutes.' }
    } until ($state.done)
    if ($state.error) { throw "Setup failed: $($state.error)" }
    Test-Translation 'inside, test signer trusted' 'Hello, how are you?'
    $data = Join-Path $env:LOCALAPPDATA "Packages\$($script:package.PackageFamilyName)\LocalCache"
    $copies = @(Get-ChildItem -LiteralPath $data -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(libomp|ggml|llama-server)' })
    Say "engine files unpacked outside the package: $($copies.Count)"
    Start-Sleep -Seconds 5
    Say "inside package, test signer trusted, would be blocked: $((Get-Reported $since $folder) -join ', ')"
    Stop-TestApp
    citool.exe --remove-policy $policies[0] -json | Out-Null

    # Reverse control: without that signer the same files must be reported.
    $policies += Add-AuditPolicy 'NoTestSigner' $false
    $since = Get-Date
    Start-App
    Test-Translation 'inside, test signer not trusted' 'Good morning.'
    Start-Sleep -Seconds 5
    Say "inside package, test signer not trusted, would be blocked: $((Get-Reported $since $folder) -join ', ')"
    Stop-TestApp
    Say 'complete'
} finally {
    try { Stop-TestApp } catch { Write-Host $_.Exception.Message }
    foreach ($id in $policies) { citool.exe --remove-policy $id -json | Out-Null }
    if ($script:package) { Remove-AppxPackage -Package $script:package.PackageFullName }
    if ($script:thumbprint) { Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$script:thumbprint" }
    Remove-Item -LiteralPath $webviewPolicy -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $output -Recurse -Force -ErrorAction SilentlyContinue
}
