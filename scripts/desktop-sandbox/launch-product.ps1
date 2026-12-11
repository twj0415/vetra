#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
if ($env:USERNAME -ne 'WDAGUtilityAccount') { throw 'Sandbox only.' }
$install = Join-Path $env:LOCALAPPDATA 'Programs\vetra'
$process = Start-Process -FilePath (Join-Path $install 'Vetra.exe') -WorkingDirectory $install -WindowStyle Normal -PassThru
Write-Output $process.Id
