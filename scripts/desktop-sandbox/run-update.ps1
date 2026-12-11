#Requires -Version 5.1
param([switch] $NativeReview, [switch] $ReuseInstalledBase, [string] $BaseVersion)
$ErrorActionPreference = 'Stop'
if ($env:USERNAME -ne 'WDAGUtilityAccount') { throw 'Sandbox only.' }
if ($BaseVersion -cnotmatch '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$') {
    throw 'Pass the exact base installer version with -BaseVersion, for example -BaseVersion v1.0.0.'
}
$inputDir = 'C:\VetraAcceptance\input\update'
$outputDir = 'C:\VetraAcceptance\results'
$install = Join-Path $env:LOCALAPPDATA 'Programs\vetra'
foreach ($process in @(Get-Process -Name Vetra -ErrorAction SilentlyContinue)) {
    if ($process.Path -ine (Join-Path $install 'Vetra.exe')) { throw 'Unexpected product process.' }
    if ($process.MainWindowHandle -ne 0 -and $process.CloseMainWindow()) {
        if (-not $process.WaitForExit(45000)) { $process.Kill(); $process.WaitForExit() }
    } elseif (-not $process.HasExited) {
        $process.Kill()
        $process.WaitForExit()
    }
}
if (Get-Process -Name vetra-sidecar -ErrorAction SilentlyContinue) { throw 'Sidecar remained before update test.' }
$cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2((Join-Path $inputDir 'localhost.cer'))
$store = New-Object Security.Cryptography.X509Certificates.X509Store('Root','CurrentUser')
try {
    $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
    $store.Add($cert)
    $arguments = @('--no-warnings', (Join-Path $inputDir 'update-workspace.mjs'), ('--base-version=' + $BaseVersion))
    if ($NativeReview) { $arguments += '--native-review' }
    if ($ReuseInstalledBase) { $arguments += '--reuse-installed-base' }
    & (Join-Path $inputDir 'node.exe') @arguments *> (Join-Path $outputDir 'update-native.log')
    if ($LASTEXITCODE -ne 0) { throw 'Sandbox update failed; see update-native.log.' }
} finally {
    $store.Remove($cert)
    $store.Close()
    $cert.Dispose()
}
