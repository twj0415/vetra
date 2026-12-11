#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $ReleaseDirectory,
    [string] $Repository = 'twj0415/vt-canvas'
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$release = (Resolve-Path -LiteralPath $ReleaseDirectory).Path
$components = Get-Content -Raw -LiteralPath (Join-Path $release 'payload/vetra-components.json') | ConvertFrom-Json
$feed = Get-Content -Raw -LiteralPath (Join-Path $release 'desktop-update-tauri.json') | ConvertFrom-Json
$version = [string]$components.version
if ($version -cnotmatch '^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$' -or
    $components.format -ne 1 -or $components.platform -cne 'windows-amd64' -or
    $version -cne "v$($feed.version)" -or [string]::IsNullOrWhiteSpace($components.update.publicKey)) {
    throw 'Expected a signed Windows x64 candidate for the formal update channel.'
}

$filename = "vetra-$version-windows-amd64-tauri-setup.exe"
$installer = Join-Path $release $filename
$asset = $feed.platforms.'windows-x86_64'
$previousKey = $env:VETRA_TAURI_UPDATE_PUBLIC_KEY
Push-Location (Join-Path $repo 'desktop/src-tauri')
try {
    $env:VETRA_TAURI_UPDATE_PUBLIC_KEY = $components.update.publicKey
    $result = & cargo run --quiet --locked --release --no-default-features --features update-integrity --bin vetra-verify-update -- $installer "$installer.sig"
    if ($LASTEXITCODE -ne 0) { throw 'Installer signature verification failed.' }
} finally {
    $env:VETRA_TAURI_UPDATE_PUBLIC_KEY = $previousKey
    Pop-Location
}
$verified = $result | ConvertFrom-Json
if ($verified.sha256 -cne $asset.sha256 -or $verified.size -ne $asset.size -or $verified.signature -cne $asset.signature) {
    throw 'Installer differs from the formal update manifest.'
}

$commit = & gh api "repos/$Repository/commits/$version" --jq '.sha'
if ($LASTEXITCODE -ne 0 -or $commit -cnotmatch '^[a-f0-9]{40}$' -or $commit -cne $components.commit) {
    throw 'The published version ref does not match the candidate source commit.'
}
$changelog = Get-Content -Raw -LiteralPath (Join-Path $repo 'CHANGELOG.md')
$heading = [regex]::Escape($version)
$section = [regex]::Match($changelog, "(?ms)^## $heading\r?\n(.*?)(?=^## |\z)")
if (-not $section.Success -or [string]::IsNullOrWhiteSpace($section.Groups[1].Value)) {
    throw "CHANGELOG.md is missing release notes for $version."
}

$temporary = [IO.Directory]::CreateTempSubdirectory('vetra-github-release-').FullName
$notes = Join-Path $temporary 'release-notes.md'
$checksum = Join-Path $temporary "$filename.sha256"
try {
    Set-Content -LiteralPath $notes -Value $section.Groups[1].Value.Trim() -Encoding utf8NoBOM
    [IO.File]::WriteAllText($checksum, "$($verified.sha256)  $filename`n")
    & gh release create $version $installer $checksum --repo $Repository --verify-tag --title $version --notes-file $notes --latest
    if ($LASTEXITCODE -ne 0) { throw 'GitHub Release publication failed.' }
} finally {
    [IO.File]::Delete($notes)
    [IO.File]::Delete($checksum)
    [IO.Directory]::Delete($temporary)
}
