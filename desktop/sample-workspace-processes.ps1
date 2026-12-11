param(
    [Parameter(Mandatory)][int]$FixturePid,
    [Parameter(Mandatory)][string]$FixtureHost,
    [Parameter(Mandatory)][string]$SampleDirectory
)

$ErrorActionPreference = 'Stop'
$SampleDirectory = (Resolve-Path -LiteralPath $SampleDirectory).ProviderPath
$fixtureRoot = Split-Path -Parent $SampleDirectory
if (!(Test-Path -LiteralPath (Join-Path $fixtureRoot '.vetra-p2-fixture') -PathType Leaf)) {
    throw 'The sampler requires an isolated workspace fixture'
}
$hostProcess = Get-Process -Id $FixturePid
if ($hostProcess.Path -ne (Resolve-Path -LiteralPath $FixtureHost).ProviderPath) {
    throw 'Unexpected workspace fixture executable'
}
$origin = $hostProcess.StartTime.ToUniversalTime()
$hostProcess.Dispose()
$identities = @{}
$counts = @{}
$clock = [Diagnostics.Stopwatch]::StartNew()
$stop = Join-Path $SampleDirectory 'stop'
while (!(Test-Path -LiteralPath $stop)) {
    if ($clock.Elapsed.TotalSeconds -ge 160) { throw 'Workspace sampling timed out' }
    $phase = 'baseline'
    foreach ($candidate in 'playback', 'released', 'closing', 'closed') {
        if (Test-Path -LiteralPath (Join-Path $SampleDirectory $candidate)) { $phase = $candidate }
    }
    $startedMs = $clock.ElapsedMilliseconds
    $rows = @(Get-CimInstance -Query 'SELECT ProcessId, ParentProcessId, CreationDate, WorkingSetSize, PrivatePageCount, Name FROM Win32_Process' |
        Where-Object { $_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $origin.AddTicks(-9) })
    $live = @{}
    foreach ($row in $rows) {
        $id = [int]$row.ProcessId
        $created = $row.CreationDate.ToUniversalTime()
        if ($id -eq $FixturePid -and [Math]::Abs(($created - $origin).Ticks) -lt 10) {
            $identities[$id] = $created
        }
        if ($identities.ContainsKey($id) -and $identities[$id] -eq $created) { $live[$id] = $row }
    }
    # Use only currently verified parents; a recycled ancestor PID is not a link.
    do {
        $added = 0
        foreach ($row in $rows) {
            $id = [int]$row.ProcessId
            $parent = [int]$row.ParentProcessId
            if (!$live.ContainsKey($id) -and $live.ContainsKey($parent) -and $row.CreationDate -ge $live[$parent].CreationDate) {
                $live[$id] = $row
                $identities[$id] = $row.CreationDate.ToUniversalTime()
                $added++
            }
        }
    } while ($added -gt 0)
    $processes = @($live.Values | Sort-Object ProcessId | ForEach-Object {
        [ordered]@{
            pid = [int]$_.ProcessId
            parent = [int]$_.ParentProcessId
            started = $_.CreationDate.ToUniversalTime().ToString('o')
            name = $_.Name
            privateBytes = [long]$_.PrivatePageCount
            workingSetBytes = [long]$_.WorkingSetSize
        }
    })
    [Console]::WriteLine(([ordered]@{
        phase = $phase
        startedMs = $startedMs
        endedMs = $clock.ElapsedMilliseconds
        processes = $processes
    } | ConvertTo-Json -Compress -Depth 4))
    $counts[$phase]++
    if ($counts[$phase] -eq 3) {
        [IO.File]::WriteAllText((Join-Path $SampleDirectory "$phase-ready"), '')
    }
    Start-Sleep -Milliseconds 100
}
