[CmdletBinding()]
param(
    [string]$MakeNsis = (Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'),
    [string]$Hooks = (Join-Path $PSScriptRoot '..\..\src-tauri\windows\hooks.nsh')
)

$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) "meowcal-nsis-$([guid]::NewGuid().ToString('N'))"
$null = New-Item -ItemType Directory -Path $root
try {
    # Give the compiled hook an isolated data root, including its Core paths.
    $isolatedHooks = (Get-Content -LiteralPath $Hooks -Raw).Replace('$APPDATA', '$EXEDIR\roaming')
    $isolatedHooks.Replace('$LOCALAPPDATA', '$EXEDIR\local') |
        Set-Content -LiteralPath (Join-Path $root 'hooks.nsh') -Encoding utf8
    Set-Content -LiteralPath (Join-Path $root 'probe.nsi') -Encoding utf8 -Value @'
Unicode true
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
!define BUNDLEID "com.meowcal.sub"
!define MAINBINARYNAME "meowcal-sub"
!define PRODUCTNAME "Meowcal Sub"
; Record which program Tauri's own check is asked to close.
!macro CheckIfAppIsRunning executablePath productName
  StrCpy $FailedToKillAppMessage "still running"
  FileOpen $R3 "$EXEDIR\closed.txt" a
  FileSeek $R3 0 END
  FileWrite $R3 "${executablePath}$\r$\n"
  FileClose $R3
!macroend
!include "hooks.nsh"
Var FailedToKillAppMessage
Var DeleteAppDataCheckboxState
Var UpdateMode
OutFile "probe.exe"

Section
  StrCpy $DeleteAppDataCheckboxState 1
  StrCpy $UpdateMode 0
  ${GetParameters} $R0
  ${GetOptions} $R0 "/KEEP" $R1
  ${IfNot} ${Errors}
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
  ${GetOptions} $R0 "/UPDATE" $R1
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  ${GetOptions} $R0 "/POSTINSTALL" $R1
  ${IfNot} ${Errors}
    StrCpy $INSTDIR "$EXEDIR\installed"
    !insertmacro NSIS_HOOK_PREINSTALL
    ; Model the point at which Tauri has copied the new executable.
    FileOpen $R2 "$INSTDIR\meowcal-sub.exe" w
    FileWrite $R2 "new main"
    FileClose $R2
    !insertmacro NSIS_HOOK_POSTINSTALL
    Goto probe_done
  ${EndIf}

  ; Match the stock Tauri uninstaller's first cleanup pass.
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RmDir /r "$EXEDIR\roaming\${BUNDLEID}"
    RmDir /r "$EXEDIR\local\${BUNDLEID}"
  ${EndIf}
  !insertmacro NSIS_HOOK_POSTUNINSTALL
  probe_done:
SectionEnd
'@
    & $MakeNsis /V2 (Join-Path $root 'probe.nsi')
    if ($LASTEXITCODE -ne 0) { throw "NSIS compilation failed ($LASTEXITCODE)." }

    # Verify old helper resources are pruned only in an update with an old install.
    $migrationFiles = @([regex]::Matches((Get-Content -LiteralPath $Hooks -Raw),
        '(?m)^\s*Delete "\$INSTDIR\\resources\\([^"\\]+)"\s*$') |
        ForEach-Object { $_.Groups[1].Value })
    foreach ($name in @('OverlayHost.exe', 'OverlayHost.dll', 'Microsoft.UI.pri', 'resources.pri')) {
        if ($name -notin $migrationFiles) { throw "The expected legacy payload is missing from the migration: $name." }
    }
    $preserved = @('installed/WebView2Loader.dll', 'installed/resources/unrelated.dll',
        'installed/resources/core/meowcal-core.exe', 'installed/resources/core/vcruntime140.dll',
        'roaming/com.meowcal.sub/config.json', 'local/Meowcal/Core/sub1/model.gguf')
    foreach ($scenario in @('in-place-update', 'manual-overwrite', 'first-install', 'without-marker', 'redirected-resources', 'retry-locked-helper')) {
        $fixture = Join-Path $root $scenario
        $resources = Join-Path $fixture 'installed/resources'
        if ($scenario -eq 'redirected-resources') {
            $outside = Join-Path $fixture 'unrelated-directory'
            $null = New-Item -ItemType Directory -Path (Join-Path $fixture 'installed'), $outside -Force
            $null = New-Item -ItemType Junction -Path $resources -Target $outside
        } else {
            $null = New-Item -ItemType Directory -Path $resources -Force
        }
        Copy-Item (Join-Path $root 'probe.exe') $fixture
        if ($scenario -ne 'first-install') {
            Set-Content -LiteralPath (Join-Path $fixture 'installed/meowcal-sub.exe') -Value 'old main'
        }
        foreach ($file in $migrationFiles) {
            if ($scenario -ne 'without-marker' -or $file -ne 'OverlayHost.exe') {
                Set-Content -LiteralPath (Join-Path $resources $file) -Value "legacy: $file"
            }
        }
        foreach ($file in $preserved) {
            $path = Join-Path $fixture $file
            $null = New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force
            Set-Content -LiteralPath $path -Value "keep: $file"
        }
        $arguments = @('/POSTINSTALL')
        if ($scenario -in @('in-place-update', 'without-marker', 'redirected-resources', 'retry-locked-helper')) { $arguments += '/UPDATE' }
        $locked = $null
        try {
            if ($scenario -eq 'retry-locked-helper') {
                $locked = [IO.File]::Open((Join-Path $resources 'OverlayHost.dll'), 'Open', 'Read', 'Read')
            }
            $process = Start-Process -FilePath (Join-Path $fixture 'probe.exe') -ArgumentList $arguments -Wait -PassThru
            if ($process.ExitCode -ne 0) { throw "NSIS failed ($($process.ExitCode)) in $scenario." }
            if ($locked) {
                if (!(Test-Path -LiteralPath (Join-Path $resources 'OverlayHost.exe'))) { throw 'A locked helper must retain the migration marker.' }
                $locked.Dispose()
                $locked = $null
                $process = Start-Process -FilePath (Join-Path $fixture 'probe.exe') -ArgumentList $arguments -Wait -PassThru
                if ($process.ExitCode -ne 0) { throw "NSIS retry failed ($($process.ExitCode))." }
            }
        } finally {
            if ($locked) { $locked.Dispose() }
        }
        foreach ($file in $migrationFiles) {
            $expected = $scenario -in @('first-install', 'without-marker', 'redirected-resources') -and
                !($scenario -eq 'without-marker' -and $file -eq 'OverlayHost.exe')
            if ((Test-Path -LiteralPath (Join-Path $resources $file)) -ne $expected) {
                throw "Unexpected legacy resource state for $file in $scenario."
            }
        }
        foreach ($file in $preserved) {
            if ((Get-Content -LiteralPath (Join-Path $fixture $file)) -cne "keep: $file") {
                throw "The migration changed $file in $scenario."
            }
        }
        Write-Output "PASS $scenario"
    }

    # A Core that is still ending is waited for. One that never lets go of its
    # file stops the installer before anything is replaced.
    foreach ($scenario in @('core-ends', 'core-stays')) {
        $fixture = Join-Path $root $scenario
        $core = Join-Path $fixture 'installed/resources/core/meowcal-core.exe'
        $main = Join-Path $fixture 'installed/meowcal-sub.exe'
        $null = New-Item -ItemType Directory -Path (Split-Path -Parent $core) -Force
        Copy-Item (Join-Path $root 'probe.exe') $fixture
        Set-Content -LiteralPath $core -Value 'old core'
        Set-Content -LiteralPath $main -Value 'old main'
        $lock = [IO.File]::Open($core, 'Open', 'Read', 'Read')
        try {
            $process = Start-Process -FilePath (Join-Path $fixture 'probe.exe') -ArgumentList '/POSTINSTALL', '/UPDATE' -PassThru
            if ($scenario -eq 'core-ends') {
                Start-Sleep -Milliseconds 1000
                if ($process.HasExited) { throw 'The installer did not wait for Core to end.' }
                $lock.Dispose()
            }
            if (-not $process.WaitForExit(30000)) {
                $process.Kill()
                throw "The installer did not finish in $scenario."
            }
        } finally {
            $lock.Dispose()
        }
        $closed = @(Get-Content -LiteralPath (Join-Path $fixture 'closed.txt') | Split-Path -Leaf)
        $text = Get-Content -LiteralPath $main -Raw
        if ($scenario -eq 'core-ends') {
            if ($process.ExitCode -ne 0 -or $text -cne 'new main') { throw 'The update did not go through once Core ended.' }
            if (($closed -join ',') -cne 'meowcal-sub.exe') { throw "Unexpected programs closed: $closed." }
        } else {
            if ($process.ExitCode -ne 2 -or $text -cnotlike 'old main*') { throw "A locked Core must stop the update ($($process.ExitCode))." }
            if (($closed -join ',') -cne 'meowcal-sub.exe,meowcal-core.exe') { throw "Unexpected programs closed: $closed." }
        }
        Write-Output "PASS $scenario"
    }

    foreach ($scenario in @('transient-roaming', 'transient-local', 'transient-model', 'keep', 'update', 'locked')) {
        $fixture = Join-Path $root $scenario
        $roaming = Join-Path $fixture 'roaming\com.meowcal.sub'
        $local = Join-Path $fixture 'local\com.meowcal.sub'
        $model = Join-Path $fixture 'local/Meowcal/Core/sub1/production'
        $shared = Join-Path $fixture 'local/Meowcal/Core/production'
        $sub2Model = Join-Path $fixture 'local/Meowcal/Core/sub2/production'
        $sub2Data = Join-Path $fixture 'roaming/com.meowcal.sub2'
        $null = New-Item -ItemType Directory -Path $roaming, $local, $model, $shared, $sub2Model, $sub2Data -Force
        Copy-Item (Join-Path $root 'probe.exe') $fixture
        foreach ($path in @($roaming, $local)) {
            Set-Content -LiteralPath (Join-Path $path 'config.json') -Value 'fixture'
            Set-Content -LiteralPath (Join-Path $path 'config.bak.json') -Value 'fixture'
        }
        Set-Content -LiteralPath (Join-Path $sub2Data 'config.json') -Value 'sub2 settings'
        foreach ($dir in @($model, $shared, $sub2Model)) {
            Set-Content -LiteralPath (Join-Path $dir 'model.gguf') -Value 'model fixture'
        }
        $modelProbe = Join-Path $model 'unlocked.tmp'
        Set-Content -LiteralPath $modelProbe -Value 'first cleanup pass probe'
        if ($scenario -eq 'transient-model') {
            $lockedFile = Join-Path $model 'model.gguf'
            $probe = $modelProbe
        } else {
            $lockRoot = if ($scenario -eq 'transient-local') { $local } else { $roaming }
            $lockedFile = Join-Path $lockRoot 'config.json'
            $probe = Join-Path $lockRoot 'config.bak.json'
        }
        $lock = $null
        try {
            if ($scenario -like 'transient-*' -or $scenario -eq 'locked') {
                $lock = [IO.File]::Open($lockedFile, 'Open', 'Read', 'Read')
            }
            $start = @{ FilePath = (Join-Path $fixture 'probe.exe'); PassThru = $true }
            if ($scenario -eq 'keep') { $start.ArgumentList = '/KEEP' }
            if ($scenario -eq 'update') { $start.ArgumentList = '/UPDATE' }
            $process = Start-Process @start
            if ($scenario -like 'transient-*') {
                $clock = [Diagnostics.Stopwatch]::StartNew()
                while ((Test-Path -LiteralPath $probe) -and $clock.ElapsedMilliseconds -lt 5000) {
                    Start-Sleep -Milliseconds 20
                }
                if ((Test-Path -LiteralPath $probe) -or -not (Test-Path -LiteralPath $lockedFile)) {
                    throw "The first cleanup pass did not leave only the locked file in $scenario."
                }
                Start-Sleep -Milliseconds 300
                $lock.Dispose()
                $lock = $null
            }
            if (-not $process.WaitForExit(5000)) {
                $process.Kill()
                throw "Cleanup did not finish within five seconds in $scenario."
            }
            if ($process.ExitCode -ne 0) { throw "NSIS failed ($($process.ExitCode)) in $scenario." }

            if ($scenario -in @('keep', 'update')) {
                foreach ($path in @($roaming, $local)) {
                    foreach ($name in @('config.json', 'config.bak.json')) {
                        if (-not (Test-Path -LiteralPath (Join-Path $path $name))) {
                            throw "Cleanup removed settings in $scenario."
                        }
                    }
                }
            } elseif ($scenario -eq 'locked') {
                if (-not (Test-Path -LiteralPath $lockedFile) -or (Test-Path -LiteralPath $local)) {
                    throw 'A persistent lock should leave only the locked app-data tree.'
                }
            } elseif ((Test-Path -LiteralPath $roaming) -or (Test-Path -LiteralPath $local)) {
                throw "Cleanup left app data after the lock released in $scenario."
            }
            if ((Test-Path -LiteralPath (Join-Path $model 'model.gguf')) -ne ($scenario -in @('keep', 'update'))) {
                throw "Unexpected default Sub 1 model state in $scenario."
            }
            foreach ($dir in @($shared, $sub2Model)) {
                if ((Get-Content -LiteralPath (Join-Path $dir 'model.gguf')) -cne 'model fixture') {
                    throw "Cleanup changed model data still used by Sub 2 in $scenario."
                }
            }
            Write-Output "PASS $scenario"
        } finally {
            if ($null -ne $lock) { $lock.Dispose() }
        }
    }
} finally {
    Remove-Item -LiteralPath $root -Recurse -Force
}
