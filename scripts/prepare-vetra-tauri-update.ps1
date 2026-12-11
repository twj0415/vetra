#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $ReleaseDirectory,
    [Parameter(Mandatory)][uri] $PublicBase,
    [Parameter(Mandatory)][string] $SigningKeyPath,
    [string] $NotesFile,
    [string] $AcceptancePublicKeyPath,
    [switch] $AcceptanceOnly,
    [switch] $RequireAuthenticode
)

$ErrorActionPreference = 'Stop'
$release = (Resolve-Path -LiteralPath $ReleaseDirectory).Path
$key = (Resolve-Path -LiteralPath $SigningKeyPath).Path
if (-not $PublicBase.IsAbsoluteUri -or $PublicBase.Scheme -ne 'https' -or
    $PublicBase.Query -or $PublicBase.Fragment -or $PublicBase.UserInfo) {
    throw 'A plain HTTPS release base URL is required.'
}
$manifestPath = Join-Path $release 'payload/vetra-components.json'
$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
$version = $manifest.version
if ($manifest.format -ne 1 -or $manifest.platform -cne 'windows-amd64' -or
    $manifest.buildId -cnotmatch '^[0-9a-f]{64}$' -or
    $version -cnotmatch '^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
    throw 'Unsupported component manifest.'
}
if ($AcceptancePublicKeyPath -and (-not $AcceptanceOnly -or $manifest.update)) {
    throw 'Use the public key recorded by the build. An explicit key is only supported for unconfigured acceptance candidates.'
}
if ($manifest.update) {
    $endpoint = $null
    if (-not [uri]::TryCreate([string]$manifest.update.endpoint, [UriKind]::Absolute, [ref]$endpoint) -or
        $endpoint.Scheme -cne 'https' -or -not $endpoint.Host -or $endpoint.UserInfo -or
        $endpoint.Query -or $endpoint.Fragment -or $endpoint.IdnHost -cne $PublicBase.IdnHost -or
        $endpoint.Port -ne $PublicBase.Port) {
        throw 'The installer and its update feed must use the same HTTPS origin.'
    }
    $publicKey = [string]$manifest.update.publicKey
} elseif ($AcceptanceOnly -and $AcceptancePublicKeyPath) {
    $publicKey = Get-Content -Raw -LiteralPath $AcceptancePublicKeyPath
} else {
    throw 'The candidate does not record an updater endpoint and public key.'
}
if ([string]::IsNullOrWhiteSpace($publicKey)) { throw 'The expected public key is missing.' }
$filename = "vetra-$version-windows-amd64-tauri-setup.exe"
$installer = Get-Item -LiteralPath (Join-Path $release $filename)
if ($installer.PSIsContainer -or $installer.Length -lt 2 -or $installer.Length -gt 2GB) {
    throw 'Installer is outside the supported size.'
}
if ($RequireAuthenticode -and (Get-AuthenticodeSignature -LiteralPath $installer.FullName).Status -ne 'Valid') {
    throw 'A valid Authenticode signature must be applied before signing the updater artifact.'
}
$signaturePath = "$($installer.FullName).sig"
$feedPath = Join-Path $release $(if ($AcceptanceOnly) { 'desktop-update-tauri.acceptance.json' } else { 'desktop-update-tauri.json' })
$notes = ''
if ($NotesFile) { $notes = Get-Content -Raw -LiteralPath $NotesFile }
$digest = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$signerArgs = @('x', '@tauri-apps/cli@2.11.2', 'signer', 'sign', '-f', $key)
if ($AcceptanceOnly -and $null -eq $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
    $signerArgs += @('-p', '')
}
$temporary = "$feedPath.$([guid]::NewGuid().ToString('N')).tmp"
$prepared = $false
$signerInvoked = $false
$previousPublicKey = $env:VETRA_TAURI_UPDATE_PUBLIC_KEY
$lock = [IO.FileStream]::new((Join-Path $release '.update-preparation.lock'), [IO.FileMode]::OpenOrCreate,
    [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
try {
    if ((Test-Path -LiteralPath $signaturePath) -or (Test-Path -LiteralPath $feedPath)) {
        throw 'The candidate already has a signature or update feed.'
    }
    $signerInvoked = $true
    & bun @signerArgs $installer.FullName *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Installer signing failed.' }
    $env:VETRA_TAURI_UPDATE_PUBLIC_KEY = $publicKey.Trim()
    Push-Location (Join-Path $PSScriptRoot '../desktop/src-tauri')
    try {
        $result = & cargo run --quiet --locked --release --no-default-features --features update-integrity --bin vetra-verify-update -- $installer.FullName $signaturePath
        if ($LASTEXITCODE -ne 0) { throw 'The installer signature failed verification against the expected public key and filename.' }
    } finally { Pop-Location }
    $verified = $result | ConvertFrom-Json
    if ($verified.sha256 -cne $digest -or $verified.size -ne $installer.Length) {
        throw 'Installer changed during signing.'
    }
    $base = $PublicBase.AbsoluteUri.TrimEnd('/')
    $feed = [ordered]@{
        version = $version.Substring(1)
        notes = $notes
        platforms = [ordered]@{
            'windows-x86_64' = [ordered]@{
                url = "$base/$version/$filename"
                signature = $verified.signature
                sha256 = $verified.sha256
                size = $verified.size
            }
        }
    }
    $json = $feed | ConvertTo-Json -Depth 6
    if ([Text.Encoding]::UTF8.GetByteCount($json) -gt 128KB) { throw 'Update feed exceeds the client size limit.' }
    Set-Content -LiteralPath $temporary -Value $json -Encoding utf8NoBOM -NoNewline
    [IO.File]::Move($temporary, $feedPath)
    $prepared = $true
} finally {
    $env:VETRA_TAURI_UPDATE_PUBLIC_KEY = $previousPublicKey
    try {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
        if ($signerInvoked -and -not $prepared -and [IO.File]::Exists($signaturePath)) { [IO.File]::Delete($signaturePath) }
    } finally { $lock.Dispose() }
}
Write-Output $feedPath
