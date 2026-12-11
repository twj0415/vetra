param([Parameter(Mandatory = $true)][string] $HostExecutable)

$ErrorActionPreference = 'Stop'
$hostPath = (Resolve-Path -LiteralPath $HostExecutable).Path
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$root = Join-Path $repo ('desktop/src-tauri/target/vetra-p2-window-' + [guid]::NewGuid().ToString('N'))
$workspace = Join-Path $root 'workspace'
$profile = Join-Path $root 'webview'
$sidecar = Join-Path $root 'vetra-sidecar.exe'
[void][IO.Directory]::CreateDirectory($workspace)
[void][IO.Directory]::CreateDirectory($profile)
[IO.File]::WriteAllText((Join-Path $root '.vetra-p2-fixture'), 'P2 smoke fixture')

Push-Location (Join-Path $repo 'backend')
try {
    go build -o $sidecar ./cmd/desktop-sidecar
    if ($LASTEXITCODE -ne 0) { throw 'Go fixture build failed' }
} finally { Pop-Location }

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$launch = [Diagnostics.ProcessStartInfo]::new($hostPath, ('--fixture-root "' + $root + '"'))
$launch.UseShellExecute = $false
$launch.CreateNoWindow = $true
$proc = [Diagnostics.Process]::Start($launch)
$sidecarProcess = $null
try {
    $deadline = [Datetime]::UtcNow.AddSeconds(45)
    $readyLabel = [string]([char]0x5df2) + [char]0x5c31 + [char]0x7eea
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $readyLabel)
    $ready = $false
    do {
        $proc.Refresh()
        if ($proc.HasExited) { throw "Host stopped before UI readiness: $($proc.ExitCode)" }
        if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
            try {
                $window = [Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
                $ready = $null -ne $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
            } catch [Windows.Automation.ElementNotAvailableException] { }
        }
        if (-not $ready) { Start-Sleep -Milliseconds 200 }
    } while (-not $ready -and [Datetime]::UtcNow -lt $deadline)
    if (-not $ready) { throw 'The WebView did not show the ready state from Tauri IPC' }

    $descriptor = @(Get-ChildItem -LiteralPath (Join-Path $workspace '.vetra/runtime') -Filter '*.json')
    if ($descriptor.Count -ne 1) { throw 'Unexpected number of fixture runtime descriptors' }
    $guest = Get-Content -LiteralPath $descriptor[0].FullName -Raw | ConvertFrom-Json
    $sidecarProcess = [Diagnostics.Process]::GetProcessById($guest.pid)
    $null = $sidecarProcess.Handle
    if (-not $proc.CloseMainWindow()) { throw 'Could not send close to fixture window' }
    if (-not $proc.WaitForExit(35000) -or $proc.ExitCode -ne 0) { throw 'Window did not close gracefully' }
    if (-not $sidecarProcess.WaitForExit(3000)) { throw 'Go child outlived the window' }
    if (Test-Path -LiteralPath $descriptor[0].FullName) { throw 'Go did not remove its runtime descriptor' }
    Write-Output 'PASS: WebView IPC ready, native close, Go exit, runtime descriptor removed'
} finally {
    if (-not $proc.HasExited) { $proc.Kill(); $null = $proc.WaitForExit(5000) }
    if ($null -ne $sidecarProcess) { $sidecarProcess.Dispose() }
    $proc.Dispose()
}
