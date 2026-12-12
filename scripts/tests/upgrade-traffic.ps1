# Packet metadata stays in the disposable VM. Only per-process totals leave it.
function Start-UpgradeTrace {
    Assert-UpgradeHost
    $script:tracePath = Join-Path $root 'traffic.etl'
    $script:traceName = "Upgrade-$env:GITHUB_RUN_ID"
    # Account for short-lived workers too, including a Core replaced at startup.
    $query = "SELECT * FROM Win32_ProcessStartTrace WHERE ProcessName='meowcal-core.exe' OR ProcessName='meowcal-sub.exe' OR ProcessName='llama-server.exe'"
    Register-CimIndicationEvent -Query $query -SourceIdentifier $traceName
    $script:watching = $true
    logman create trace $traceName -o $tracePath -p Microsoft-Windows-Kernel-Network '0xffffffffffffffff' 5 -ets | Out-Null
    if ($LASTEXITCODE) { throw 'Network recording unavailable.' }
    $script:recording = $true
}

function Stop-UpgradeTrace {
    if ($script:watching) {
        Unregister-Event -SourceIdentifier $traceName
        $script:watching = $false
        $names = @{'meowcal-core.exe'='core'; 'llama-server.exe'='server'; 'meowcal-sub.exe'='app'}
        foreach ($event in Get-Event -SourceIdentifier $traceName -ErrorAction SilentlyContinue) {
            $started = $event.SourceEventArgs.NewEvent
            if ($started.ProcessID -gt 0 -and $names.ContainsKey($started.ProcessName)) {
                $processes[[int]$started.ProcessID] = $names[$started.ProcessName]
            }
        }
    }
    if ($script:recording) {
        logman stop $traceName -ets | Out-Null
        if ($LASTEXITCODE) { throw 'Network recording did not stop.' }
        $script:recording = $false
    }
}

function Add-Traffic($Totals, $Kind, $Source, $Destination, [long]$Size) {
    $local = [Net.IPAddress]::IsLoopback([Net.IPAddress]::new($Source)) -and
        [Net.IPAddress]::IsLoopback([Net.IPAddress]::new($Destination))
    if ($local) {
        $Totals.localEvents++
        $Totals.localBytes += $Size
    } else {
        $Totals.externalEvents++
        $Totals.externalBytes += $Size
        if ($Kind -in @(11,27,43,59)) { $Totals.receivedBytes += $Size }
    }
}

function Get-UpgradeTraffic($Processes) {
    $counts = @{}
    foreach ($name in $Processes.Values) {
        $counts[$name] = @{localEvents=0; localBytes=0L; externalEvents=0; externalBytes=0L; receivedBytes=0L}
    }
    # Network provider payload starts with PID, size, destination and source.
    # Header PID can instead be the kernel or an unrelated receive thread.
    Get-WinEvent -Path $tracePath -Oldest | ForEach-Object {
        if ($_.ProviderName -eq 'Microsoft-Windows-Kernel-Network' -and
            $_.Id -in @(10,11,12,14,16,26,27,28,30,32,42,43,58,59)) {
            $fields = $_.Properties
            $process = if ($fields[0].Value -le [int]::MaxValue) { $Processes[[int]$fields[0].Value] }
            if ($process) {
                Add-Traffic $counts[$process] $_.Id $fields[3].Value $fields[2].Value $fields[1].Value
            }
        }
    }
    return $counts
}

function Assert-UpgradeTraffic($Counts) {
    # A real Core-to-server translation must exercise this very trace.
    if ($Counts.core.localBytes -le 0 -or $Counts.server.localBytes -le 0) {
        throw 'Missing positive control for network recording.'
    }
    foreach ($name in 'app','core','server') {
        if ($Counts[$name].externalEvents -ne 0) { throw 'Unexpected external app traffic.' }
    }
}
