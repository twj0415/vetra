param([switch] $MediaAcceptance)

$ErrorActionPreference = 'Stop'
$webDir = Join-Path $PSScriptRoot '../web'
$tauriDir = Join-Path $PSScriptRoot 'src-tauri'
$previousMedia = $env:VETRA_FULL_MEDIA_RESOURCES
$previousConfig = $env:TAURI_CONFIG
$previousDebug = $env:CARGO_PROFILE_DEV_DEBUG
try {
    $uiTarget = if ($MediaAcceptance) { 'target/workspace-media-ui' } else { 'target/workspace-ui' }
    $hostTarget = if ($MediaAcceptance) { 'target/workspace-media-host' } else { 'target/workspace-host' }
    $viteConfig = if ($MediaAcceptance) { @('--config', 'test/fixtures/tauri-media.vite.config.ts') } else { @() }
    $env:VETRA_FULL_MEDIA_RESOURCES = if ($MediaAcceptance) { '1' } else { '0' }
    Push-Location $webDir
    try {
        bun x --no-install vite build @viteConfig --outDir "../desktop/src-tauri/$uiTarget" --emptyOutDir --logLevel warn
        if ($LASTEXITCODE -ne 0) { throw 'Web fixture build failed' }
    } finally { Pop-Location }

    $config = Get-Content -Raw -LiteralPath (Join-Path $tauriDir 'tauri.conf.json') | ConvertFrom-Json -AsHashtable
    $config.productName = 'Vetra P3 Workspace Fixture'
    $config.identifier = 'dev.vetra.p3-fixture'
    $config.build.frontendDist = $uiTarget
    $env:TAURI_CONFIG = $config | ConvertTo-Json -Depth 20 -Compress
    $env:CARGO_PROFILE_DEV_DEBUG = '0'
    Push-Location $tauriDir
    try {
        cargo build --locked --offline --features workspace-fixture --target-dir $hostTarget
        if ($LASTEXITCODE -ne 0) { throw 'Tauri fixture build failed' }
    } finally { Pop-Location }
} finally {
    $env:VETRA_FULL_MEDIA_RESOURCES = $previousMedia
    $env:TAURI_CONFIG = $previousConfig
    $env:CARGO_PROFILE_DEV_DEBUG = $previousDebug
}
