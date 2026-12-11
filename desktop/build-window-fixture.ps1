$ErrorActionPreference = 'Stop'
$tauriDir = Join-Path $PSScriptRoot 'src-tauri'
$previousConfig = $env:TAURI_CONFIG

Push-Location $tauriDir
try {
    $env:TAURI_CONFIG = Get-Content -Raw -LiteralPath 'tauri.window-fixture.conf.json'
    cargo +stable build --locked --offline --features window --bin vetra-desktop
    if ($LASTEXITCODE -ne 0) { throw 'Tauri window fixture build failed' }
} finally {
    Pop-Location
    $env:TAURI_CONFIG = $previousConfig
}
