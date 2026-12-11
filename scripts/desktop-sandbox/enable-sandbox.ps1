#Requires -Version 5.1
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$encoding = New-Object System.Text.UTF8Encoding($false)
$result = [ordered]@{ state = 'running'; restartNeeded = $null; error = $null }
$resultPath = Join-Path $PSScriptRoot 'enable-result.json'
try {
    Start-Transcript -LiteralPath (Join-Path $PSScriptRoot 'enable-sandbox.log') -Force | Out-Null
    $feature = Get-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM
    if ($feature.State -eq 'Enabled') {
        $result.state = 'enabled'
        $result.restartNeeded = $false
    } else {
        $change = Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All -NoRestart
        $result.state = 'enabled'
        $result.restartNeeded = [bool]$change.RestartNeeded
    }
} catch {
    $result.state = 'failed'
    $result.error = $_.Exception.Message
} finally {
    [IO.File]::WriteAllText($resultPath, ($result | ConvertTo-Json), $encoding)
    try { Stop-Transcript | Out-Null } catch { }
}
if ($result.state -eq 'failed') { exit 1 }
