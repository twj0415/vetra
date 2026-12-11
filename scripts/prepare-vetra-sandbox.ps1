#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $ReleaseDirectory,
    [string] $WebViewInstallerPath,
    [string] $FixedWebViewArchivePath,
    [switch] $EnableSandbox,
    [switch] $Launch,
    [switch] $UseFixedWebViewRuntime
)

$ErrorActionPreference = 'Stop'
if ($UseFixedWebViewRuntime -and -not $FixedWebViewArchivePath) {
    throw 'UseFixedWebViewRuntime requires FixedWebViewArchivePath.'
}
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$release = (Resolve-Path -LiteralPath $ReleaseDirectory).Path
$manifestPath = Join-Path $release 'payload/vetra-components.json'
$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
if ($manifest.platform -ne 'windows-amd64' -or $manifest.version -notmatch '^v\d+\.\d+\.\d+$') {
    throw 'Expected a Windows x64 desktop release manifest.'
}
$installer = Join-Path $release "vetra-$($manifest.version)-windows-amd64-tauri-setup.exe"
$null = Get-Item -LiteralPath $installer
$runId = [guid]::NewGuid().ToString('N')
$run = (New-Item -ItemType Directory -Path (Join-Path $repo ".local/p8-sandbox-$runId")).FullName
$inputDir = (New-Item -ItemType Directory -Path (Join-Path $run 'input')).FullName
$outputDir = (New-Item -ItemType Directory -Path (Join-Path $run 'results')).FullName
$encoding = New-Object System.Text.UTF8Encoding($false)
Copy-Item -LiteralPath $installer -Destination (Join-Path $inputDir 'candidate-setup.exe')
Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $inputDir 'vetra-components.json')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'desktop-sandbox/run-acceptance.ps1') -Destination $inputDir
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'desktop-sandbox/inspect-workspace.mjs') -Destination $inputDir
Copy-Item -LiteralPath (Join-Path $release 'payload/Vetra.exe') -Destination (Join-Path $inputDir 'runtime-check.exe')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'desktop-sandbox/enable-sandbox.ps1') -Destination $run
$digest = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
if ((Get-FileHash -LiteralPath (Join-Path $inputDir 'candidate-setup.exe')).Hash.ToLowerInvariant() -cne $digest) {
    throw 'Copied installer digest mismatch.'
}
if ($WebViewInstallerPath) {
    $runtimeInstaller = (Resolve-Path -LiteralPath $WebViewInstallerPath).Path
    $signature = Get-AuthenticodeSignature -LiteralPath $runtimeInstaller
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation(?:,|$)') {
        throw 'WebView2 installer must have a valid Microsoft Authenticode signature.'
    }
    Copy-Item -LiteralPath $runtimeInstaller -Destination (Join-Path $inputDir 'webview2-runtime.exe')
}
$fixedArchiveDigest = $null
if ($FixedWebViewArchivePath) {
    $archive = (Get-Item -LiteralPath $FixedWebViewArchivePath).FullName
    Copy-Item -LiteralPath $archive -Destination (Join-Path $inputDir 'fixed-runtime.cab')
    $fixedArchiveDigest = (Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant()
}
$configuration = [ordered]@{
    format = 1; runId = $runId; hostComputer = $env:COMPUTERNAME
    version = $manifest.version.Substring(1); buildId = $manifest.buildId
    installerSha256 = $digest
    manifestSha256 = (Get-FileHash -LiteralPath $manifestPath).Hash.ToLowerInvariant()
    runtimeProbeSha256 = (Get-FileHash -LiteralPath (Join-Path $inputDir 'runtime-check.exe')).Hash.ToLowerInvariant()
    fixedRuntimeArchiveSha256 = $fixedArchiveDigest
}
[IO.File]::WriteAllText((Join-Path $inputDir 'run.json'), ($configuration | ConvertTo-Json), $encoding)
$escapedInput = [Security.SecurityElement]::Escape($inputDir)
$escapedOutput = [Security.SecurityElement]::Escape($outputDir)
$runtimeArgument = if ($UseFixedWebViewRuntime) { ' -UseFixedWebViewRuntime' } else { '' }
# Only these two dedicated folders cross the host/guest boundary.
$wsb = @"
<Configuration>
  <MemoryInMB>8192</MemoryInMB>
  <VGpu>Disable</VGpu>
  <Networking>Disable</Networking>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <AudioInput>Disable</AudioInput>
  <VideoInput>Disable</VideoInput>
  <PrinterRedirection>Disable</PrinterRedirection>
  <MappedFolders>
    <MappedFolder><HostFolder>$escapedInput</HostFolder><SandboxFolder>C:\VetraAcceptance\input</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$escapedOutput</HostFolder><SandboxFolder>C:\VetraAcceptance\results</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand>
    <Command>powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File C:\VetraAcceptance\input\run-acceptance.ps1$runtimeArgument</Command>
  </LogonCommand>
</Configuration>
"@
$sandboxFile = Join-Path $run 'Vetra-P8.wsb'
[IO.File]::WriteAllText($sandboxFile, $wsb, $encoding)
$descriptor = [ordered]@{
    runId = $runId; directory = $run; sandboxFile = $sandboxFile
    installerSha256 = $digest; version = $configuration.version
    preparedOnly = $true; guestExecuted = $false
}
[IO.File]::WriteAllText((Join-Path $run 'prepared.json'), ($descriptor | ConvertTo-Json), $encoding)
Write-Output ($descriptor | ConvertTo-Json)
$sandboxExe = Join-Path $env:WINDIR 'System32/WindowsSandbox.exe'
if ($EnableSandbox -and -not (Test-Path -LiteralPath $sandboxExe)) {
    $powershell = Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $arguments = '-NoLogo -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $run 'enable-sandbox.ps1') + '"'
    $helper = Start-Process -FilePath $powershell -Verb RunAs -ArgumentList $arguments -WindowStyle Hidden -PassThru
    Write-Output "Sandbox enable request started; process $($helper.Id). The helper never reboots Windows."
}
if ($Launch) {
    if (-not (Test-Path -LiteralPath $sandboxExe)) { throw "Windows Sandbox is not ready. Prepared launch file: $sandboxFile" }
    $null = Start-Process -FilePath $sandboxExe -ArgumentList ('"' + $sandboxFile + '"') -PassThru
    Write-Output 'Sandbox launch requested; inspect results/status.json for actual guest progress.'
}
