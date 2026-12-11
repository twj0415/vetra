#Requires -Version 5.1
param([switch] $ResumeAfterReviewedStartup, [switch] $VerifyWebViewViaCdp, [switch] $UseFixedWebViewRuntime)
$ErrorActionPreference = 'Stop'
$inputDir = 'C:\VetraAcceptance\input'
$outputDir = 'C:\VetraAcceptance\results'
$encoding = New-Object System.Text.UTF8Encoding($false)
# Refuse ordinary host execution, even if somebody maps/copies these folders there.
if ($env:USERNAME -ne 'WDAGUtilityAccount' -or
    [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\') -cne $inputDir) {
    throw 'Run this script only as WDAGUtilityAccount inside the prepared Windows Sandbox.'
}
$configuration = Get-Content -Raw -LiteralPath (Join-Path $inputDir 'run.json') | ConvertFrom-Json
if ($env:COMPUTERNAME -eq $configuration.hostComputer) { throw 'The acceptance guest must differ from its preparation host.' }
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\vetra'
$installState = 'HKCU:\Software\Vetra\InstallerState'
$install = Join-Path $env:LOCALAPPDATA 'Programs/vetra'
$workspace = Join-Path $env:APPDATA 'vetra'
$database = Join-Path $workspace 'vetra.db'
$runtimeDir = Join-Path $env:USERPROFILE '.vetra/runtime'
$setup = Join-Path $inputDir 'candidate-setup.exe'
$app = $null
$result = [ordered]@{
    runId = $configuration.runId; state = 'running'; stage = 'environment'
    version = $configuration.version; installerSha256 = $configuration.installerSha256
    checks = @(); error = $null; visualReview = 'pending'
    missingWebViewInteractive = 'not_exercised'; update = 'not_exercised'
    runtimeConfiguration = if ($env:WEBVIEW2_BROWSER_EXECUTABLE_FOLDER) { 'explicit_fixed_runtime' } else { 'system_runtime' }
}

function Save-Result([string] $Stage, [string] $State = 'running') {
    $result.stage = $Stage
    $result.state = $State
    $result.updatedAt = [DateTime]::UtcNow.ToString('o')
    $temporary = Join-Path $outputDir 'status.tmp'
    [IO.File]::WriteAllText($temporary, ($result | ConvertTo-Json -Depth 8), $encoding)
    Move-Item -LiteralPath $temporary -Destination (Join-Path $outputDir 'status.json') -Force
    Write-Host "$State : $Stage"
}

function Pass([string] $Name) {
    $result.checks += $Name
    Save-Result $Name
}

function Run-Native([string] $Executable, [string[]] $Arguments, [string] $Label, [int] $ExpectedExit = 0) {
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $Executable
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    foreach ($argument in $Arguments) {
        if ($argument.Contains('"') -or $argument.EndsWith('\')) { throw 'Unsupported process argument quoting.' }
    }
    # NSIS recognizes /S only as a bare token; quote arguments that actually need it.
    $start.Arguments = (($Arguments | ForEach-Object {
        if ($_ -match '\s' -or $_ -eq '') { '"' + $_ + '"' } else { $_ }
    }) -join ' ')
    $process = [Diagnostics.Process]::Start($start)
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit(300000)) {
        $process.Kill()
        $process.WaitForExit()
        throw "$Label timed out."
    }
    $text = $stdout.GetAwaiter().GetResult()
    [IO.File]::WriteAllText((Join-Path $outputDir "$Label.stdout.log"), $text, $encoding)
    [IO.File]::WriteAllText((Join-Path $outputDir "$Label.stderr.log"), $stderr.GetAwaiter().GetResult(), $encoding)
    if ($process.ExitCode -ne $ExpectedExit) { throw "$Label exit $($process.ExitCode), expected $ExpectedExit." }
    return $text
}

function Get-WebViewVersions {
    $subkey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($hive in @([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryHive]::CurrentUser)) {
        $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Registry32)
        try {
            $key = $baseKey.OpenSubKey($subkey)
            if ($key) {
                try {
                    $value = [string]$key.GetValue('pv')
                    if ($value -and $value -ne '0.0.0.0') { "$hive : $value" }
                } finally { $key.Dispose() }
            }
        } finally { $baseKey.Dispose() }
    }
}

function Test-WebViewRuntime([string] $Executable) {
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $Executable
    $start.Arguments = '--check-webview-runtime'
    $start.UseShellExecute = $false
    $process = [Diagnostics.Process]::Start($start)
    if (-not $process.WaitForExit(30000)) {
        $process.Kill()
        $process.WaitForExit()
        throw 'Runtime loader probe timed out.'
    }
    if ($process.ExitCode -notin @(0,3)) { throw 'Runtime probe returned an unexpected exit.' }
    return $process.ExitCode
}

function Use-FixedRuntime {
    $archive = Join-Path $inputDir 'fixed-runtime.cab'
    if (-not $configuration.fixedRuntimeArchiveSha256 -or
        (Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant() -cne $configuration.fixedRuntimeArchiveSha256) {
        throw 'Fixed runtime archive identity mismatch.'
    }
    $fixedRoot = (New-Item -ItemType Directory -Path 'C:\VetraRuntimeFixed').FullName
    $null = Run-Native (Join-Path $env:WINDIR 'System32\expand.exe') @($archive, '-F:*', $fixedRoot) 'fixed-runtime-expand'
    $browsers = @(Get-ChildItem -LiteralPath $fixedRoot -Recurse -File -Filter msedgewebview2.exe)
    if ($browsers.Count -ne 1) { throw 'Expected exactly one fixed runtime browser.' }
    $browser = $browsers[0]
    $signature = Get-AuthenticodeSignature -LiteralPath $browser.FullName
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation(?:,|$)') {
        throw 'Fixed WebView2 runtime is not signed by Microsoft.'
    }
    $evidence = @{
        source = 'verified_microsoft_fixed_runtime'
        version = $browser.VersionInfo.ProductVersion
        sha256 = (Get-FileHash -LiteralPath $browser.FullName).Hash.ToLowerInvariant()
        evergreenInstallationClaimed = $false
    }
    [IO.File]::WriteAllText((Join-Path $outputDir 'runtime-preparation.json'), ($evidence | ConvertTo-Json), $encoding)
    $env:WEBVIEW2_BROWSER_EXECUTABLE_FOLDER = $browser.DirectoryName
    $result.runtimeConfiguration = 'explicit_fixed_runtime'
}

function Install-Candidate {
    $null = Run-Native $setup @('/S') 'install'
    $installed = Get-ItemProperty -LiteralPath $registration
    if ($installed.InstallLocation -ne $install -or $installed.DisplayVersion -ne $configuration.version -or
        (Test-Path -LiteralPath $installState)) { throw 'Installation registration or pending state mismatch.' }
}

function Assert-Components {
    $manifest = Get-Content -Raw -LiteralPath (Join-Path $inputDir 'vetra-components.json') | ConvertFrom-Json
    $installedManifest = Get-Content -Raw -LiteralPath (Join-Path $install 'vetra-components.json') | ConvertFrom-Json
    if ($installedManifest.buildId -cne $configuration.buildId) { throw 'Installed build identity mismatch.' }
    $prefix = [IO.Path]::GetFullPath($install).TrimEnd('\') + '\'
    foreach ($file in $manifest.files) {
        $path = [IO.Path]::GetFullPath((Join-Path $install $file.path))
        if (-not $path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Manifest path escapes the installation.' }
        $entry = Get-Item -LiteralPath $path
        if ($entry.Length -ne $file.size -or (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() -cne $file.sha256) {
            throw "Installed component mismatch: $($file.path)"
        }
    }
    $result.componentCount = @($manifest.files).Count
}

function Start-Workspace {
    $previousArguments = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-address=127.0.0.1 --remote-debugging-port=48444'
    try {
        $script:app = Start-Process -FilePath (Join-Path $install 'Vetra.exe') -WorkingDirectory $install -PassThru
    } finally { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArguments }
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    while ([DateTime]::UtcNow -lt $deadline) {
        $script:app.Refresh()
        if ($script:app.HasExited) { throw "Application exited early: $($script:app.ExitCode)" }
        foreach ($descriptor in @(Get-ChildItem -LiteralPath $runtimeDir -Filter '*.json' -ErrorAction SilentlyContinue)) {
            $info = Get-Content -Raw -LiteralPath $descriptor.FullName | ConvertFrom-Json
            $sidecar = Get-Process -Id $info.pid -ErrorAction SilentlyContinue
            if ($sidecar -and $sidecar.Path -ieq (Join-Path $install 'vetra-sidecar.exe') -and
                (Test-Path -LiteralPath $database) -and $script:app.MainWindowHandle -ne 0) {
                $result.runtimeVersion = $info.version
                $result.workspacePid = $info.pid
                if ($VerifyWebViewViaCdp) {
                    $null = Run-Native (Join-Path $install 'agent-host/runtime/node.exe') @((Join-Path $inputDir 'inspect-workspace.mjs'), '--wait-ready') 'webview-ready'
                }
                return
            }
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'Installed application did not initialize its window, Go runtime and database.'
}

function Stop-Workspace {
    if ($script:app -and -not $script:app.HasExited) {
        if (-not $script:app.CloseMainWindow() -or -not $script:app.WaitForExit(45000)) { throw 'Application did not close normally.' }
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        $remaining = @(Get-Process -Name Vetra,vetra-sidecar -ErrorAction SilentlyContinue | Where-Object {
            $_.Path -and [IO.Path]::GetDirectoryName($_.Path) -ieq $install
        })
        $descriptors = @(Get-ChildItem -LiteralPath $runtimeDir -Filter '*.json' -ErrorAction SilentlyContinue)
        if ($remaining.Count -eq 0 -and $descriptors.Count -eq 0) { return }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Installed runtime or discovery record remained after normal close.'
}

function Uninstall-Candidate {
    $null = Run-Native (Join-Path $install 'Uninstall.exe') @('/S') 'uninstall'
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        if (-not (Test-Path -LiteralPath $registration) -and -not (Test-Path -LiteralPath (Join-Path $install 'Vetra.exe'))) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Uninstall did not remove program and registration.'
}

try {
    Start-Transcript -LiteralPath (Join-Path $outputDir 'acceptance.log') -Force | Out-Null
    if ($ResumeAfterReviewedStartup) {
        $previous = Get-Content -Raw -LiteralPath (Join-Path $outputDir 'status.json') | ConvertFrom-Json
        if ($previous.installerSha256 -cne $configuration.installerSha256 -or
            $previous.checks -notcontains 'installed_cli_node_ffmpeg_ffprobe_execute') { throw 'No matching completed installation to resume.' }
        $result.checks = @($previous.checks)
        $result.visualReview = 'initial_rendered_workspace_observed'
        $script:app = Get-Process -Name Vetra -ErrorAction Stop
        if (@($script:app).Count -ne 1 -or $script:app.Path -ine (Join-Path $install 'Vetra.exe')) { throw 'Unexpected installed workspace process.' }
        Assert-Components
    } else {
    Save-Result 'environment'
    foreach ($path in @($install, $workspace, $registration, $installState, (Join-Path $env:LOCALAPPDATA 'app.vetra.desktop'))) {
        if (Test-Path -LiteralPath $path) { throw 'Expected a fresh Sandbox profile with no Vetra installation or data.' }
    }
    if ($UseFixedWebViewRuntime) { Use-FixedRuntime }
    $os = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $environment = [ordered]@{
        edition = $os.EditionID; build = $os.CurrentBuild
        webViewVersions = @(Get-WebViewVersions)
        runtimeConfiguration = $result.runtimeConfiguration
        developmentCommands = @(Get-Command go,rustc,cargo,node,bun -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
    }
    [IO.File]::WriteAllText((Join-Path $outputDir 'environment.json'), ($environment | ConvertTo-Json -Depth 4), $encoding)
    if ((Get-FileHash -LiteralPath $setup).Hash.ToLowerInvariant() -cne $configuration.installerSha256 -or
        (Get-FileHash -LiteralPath (Join-Path $inputDir 'vetra-components.json')).Hash.ToLowerInvariant() -cne $configuration.manifestSha256) {
        throw 'Mapped acceptance inputs differ from prepared candidate.'
    }
    Pass 'fresh_profile_and_exact_package'
    $runtimeProbe = Join-Path $inputDir 'runtime-check.exe'
    if ((Get-FileHash -LiteralPath $runtimeProbe).Hash.ToLowerInvariant() -cne $configuration.runtimeProbeSha256) { throw 'Runtime probe digest mismatch.' }
    $probeExit = Test-WebViewRuntime $runtimeProbe
    $result.initialRuntimeProbeExit = $probeExit
    if ($probeExit -eq 3) {
        if ($UseFixedWebViewRuntime) { throw 'The fixed WebView2 runtime is not loadable.' }
        $null = Run-Native $setup @('/S') 'missing-webview-silent' 3
        if ((Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath $registration) -or (Test-Path -LiteralPath $installState)) {
            throw 'Missing WebView2 rejection wrote installation state.'
        }
        Pass 'actual_missing_webview_rejected_before_install'
        Save-Result 'awaiting_missing_webview_dialog_review'
        # Leave the real native prompt visible for an operator; never fake the OS registration.
        $dialog = Start-Process -FilePath $setup -PassThru
        if (-not $dialog.WaitForExit(1200000)) { $dialog.Kill(); $dialog.WaitForExit(); throw 'WebView2 dialog review timed out.' }
        if ($dialog.ExitCode -ne 3) { throw 'Unexpected interactive missing-runtime exit.' }
        $result.missingWebViewInteractive = 'shown_review_pending'
        $webViewSetup = Join-Path $inputDir 'webview2-runtime.exe'
        if (-not (Test-Path -LiteralPath $webViewSetup)) {
            Save-Result 'needs_microsoft_signed_webview_installer' 'blocked'
            return
        }
        $signature = Get-AuthenticodeSignature -LiteralPath $webViewSetup
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation(?:,|$)') {
            throw 'WebView2 runtime installer is not signed by Microsoft.'
        }
        try {
            $null = Run-Native $webViewSetup @('/silent', '/install') 'webview-runtime'
            $result.systemRuntimeInstallation = 'passed'
        } catch {
            $result.systemRuntimeInstallation = 'failed'
            $result.systemRuntimeError = $_.Exception.Message
            if (-not $configuration.fixedRuntimeArchiveSha256) { throw }
            Use-FixedRuntime
        }
        if ((Test-WebViewRuntime $runtimeProbe) -ne 0) { throw 'WebView2 installation did not provide a loadable runtime.' }
        Pass 'microsoft_webview_runtime_available_in_guest'
    }
    Save-Result 'installing_candidate'
    Install-Candidate
    Assert-Components
    $shell = New-Object -ComObject WScript.Shell
    foreach ($shortcut in @((Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Vetra.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Programs')) 'Vetra/Vetra.lnk'))) {
        if (-not (Test-Path -LiteralPath $shortcut) -or $shell.CreateShortcut($shortcut).TargetPath -ine (Join-Path $install 'Vetra.exe')) {
            throw 'Installed shortcut mismatch.'
        }
    }
    Pass 'installation_all_components_and_shortcuts'
    $null = Run-Native (Join-Path $install 'cli/vetra.exe') @('--help') 'cli-help'
    $null = Run-Native (Join-Path $install 'agent-host/runtime/node.exe') @('--version') 'node-version'
    $null = Run-Native (Join-Path $install 'media-runtime/ffmpeg.exe') @('-version') 'ffmpeg-version'
    $null = Run-Native (Join-Path $install 'media-runtime/ffprobe.exe') @('-version') 'ffprobe-version'
    Pass 'installed_cli_node_ffmpeg_ffprobe_execute'
    Save-Result 'starting_installed_workspace'
    Start-Workspace
    }
    # Inspect only this new guest database; no host workspace or credentials are mapped.
    $query = "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});const r=d.prepare('SELECT id FROM workspaces LIMIT 1').get();if(!r)process.exit(2);console.log(r.id);d.close()"
    $scope = (Run-Native (Join-Path $install 'agent-host/runtime/node.exe') @('--no-warnings','-e',$query,$database) 'workspace-id').Trim()
    if (-not $scope) { throw 'New workspace identity is empty.' }
    Pass 'installed_window_runtime_and_workspace_created'
    Stop-Workspace
    Pass 'normal_close_cleans_runtime_and_descriptor'
    $databaseDigest = (Get-FileHash -LiteralPath $database).Hash
    $key = Join-Path $workspace '.settings-key'
    $keyDigest = if (Test-Path -LiteralPath $key) { (Get-FileHash -LiteralPath $key).Hash } else { $null }
    Move-Item -LiteralPath (Join-Path $install 'vetra-sidecar.exe') -Destination (Join-Path $env:TEMP 'held-vetra-test-sidecar.exe')
    Install-Candidate
    Assert-Components
    Install-Candidate
    Assert-Components
    if ((Get-FileHash -LiteralPath $database).Hash -cne $databaseDigest) { throw 'Repair changed workspace database.' }
    Pass 'same_package_repairs_missing_sidecar_and_repeated_repair'
    Uninstall-Candidate
    foreach ($shortcut in @((Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Vetra.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Programs')) 'Vetra/Vetra.lnk'))) {
        if (Test-Path -LiteralPath $shortcut) { throw 'Uninstall left a product shortcut.' }
    }
    if ((Get-FileHash -LiteralPath $database).Hash -cne $databaseDigest) { throw 'Uninstall changed workspace database.' }
    if ($keyDigest -and (Get-FileHash -LiteralPath $key).Hash -cne $keyDigest) { throw 'Uninstall changed workspace encryption key.' }
    Pass 'uninstall_removes_program_and_keeps_workspace_and_key'
    Install-Candidate
    Assert-Components
    if ((Get-FileHash -LiteralPath $database).Hash -cne $databaseDigest) { throw 'Reinstallation changed workspace database.' }
    Start-Workspace
    $reopenedScope = (Run-Native (Join-Path $install 'agent-host/runtime/node.exe') @('--no-warnings','-e',$query,$database) 'reopened-workspace-id').Trim()
    if ($reopenedScope -cne $scope) { throw 'Reinstallation opened a different workspace.' }
    Pass 'reinstallation_reopens_same_workspace'
    # The live window stays visible; automation success is separate from visual and full release acceptance.
    Save-Result 'awaiting_visual_review' 'automated_checks_passed'
} catch {
    $result.error = $_.Exception.Message
    Save-Result $result.stage 'failed'
    if ($app -and -not $app.HasExited) {
        try { $null = $app.CloseMainWindow(); if (-not $app.WaitForExit(10000)) { $app.Kill(); $app.WaitForExit() } } catch { }
    }
} finally {
    $installerLogs = Join-Path $env:LOCALAPPDATA 'vetra/Installer'
    if (Test-Path -LiteralPath $installerLogs) { Copy-Item -LiteralPath $installerLogs -Destination (Join-Path $outputDir 'installer-logs') -Recurse -Force }
    try { Stop-Transcript | Out-Null } catch { }
}
