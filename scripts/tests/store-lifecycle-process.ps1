Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport,Guid("2e941141-7f97-4756-ba1d-9decde894a3d"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivation { void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id,[MarshalAs(UnmanagedType.LPWStr)] string args,uint options,out uint pid); }
public static class Activation { public static uint Launch(string id) { var a=(IActivation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"))); uint pid; a.ActivateApplication(id,null,0,out pid); return pid; } }
'@
function Invoke-Installer($File, $Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -WindowStyle Hidden -PassThru
    if (-not $process.WaitForExit(180000)) { throw 'Installer timed out.' }
    if ($process.ExitCode -ne 0) { throw 'Installer failed.' }
}

function Invoke-Cleanup([scriptblock]$Action) {
    try { & $Action } catch { $result.cleanup = $false }
}

function Stop-TestApp([string]$ExecutablePath) {
    if ($script:socket -and $script:socket.State -eq [Net.WebSockets.WebSocketState]::Open) {
        try { $null = Invoke-AppScript "window.__TAURI__.core.invoke('prepare_for_update')" } catch { $_.Exception.Message | Add-Content "$output/stop-errors.txt" }
        $script:socket.Dispose()
    }
    if ($script:appPid) {
        $process = Get-Process -Id $script:appPid -ErrorAction SilentlyContinue
        if (-not $ExecutablePath) {
            $ExecutablePath = if ($script:directExecutable -and $process.Path -eq $script:directExecutable) {
                $script:directExecutable
            } else { Join-Path $script:package.InstallLocation 'meowcal-sub.exe' }
        }
        if ($process -and $process.Path -eq $ExecutablePath) {
            $tree = @(Get-CimInstance Win32_Process)
            # A process whose parent exited keeps that parent's id, which Windows can
            # reuse; only a process created after its parent is that parent's child.
            $ownedStarts = [Collections.Generic.Dictionary[uint32,datetime]]::new()
            $ownedStarts[[uint32]$script:appPid] = ($tree | Where-Object ProcessId -eq $script:appPid).CreationDate
            do {
                $changed = $false
                foreach ($child in $tree) {
                    $parent = [uint32]$child.ParentProcessId
                    if ($ownedStarts.ContainsKey($parent) -and -not $ownedStarts.ContainsKey([uint32]$child.ProcessId) -and $child.CreationDate -ge $ownedStarts[$parent]) {
                        $ownedStarts[[uint32]$child.ProcessId] = $child.CreationDate
                        $changed = $true
                    }
                }
            } while ($changed)
            $owned = @(foreach ($ownedId in $ownedStarts.Keys) {
                $child = Get-Process -Id $ownedId -ErrorAction SilentlyContinue
                if ($child) { $null = $child.Handle; $child }
            })
            $owned | Select-Object Id,ProcessName,Path,StartTime | ConvertTo-Json -Compress | Add-Content "$output/stopped-processes.jsonl"
            Stop-Process -Id $script:appPid
            $script:appPid = $null
            $deadline = (Get-Date).AddSeconds(20)
            do {
                $remaining = @($owned | Where-Object { -not $_.HasExited })
                if (-not $remaining.Count) { break }
                Start-Sleep -Milliseconds 200
            } while ((Get-Date) -lt $deadline)
            if ($remaining.Count) {
                $remaining | Select-Object Id,ProcessName,Path | ConvertTo-Json | Set-Content "$output/remaining-processes.json"
                throw 'Test application children remained alive after shutdown; deployment was not retried.'
            }
        }
        $script:appPid = $null
    }
}
