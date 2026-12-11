#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $Payload,
    [Parameter(Mandatory)][string] $NodeRuntime
)

$ErrorActionPreference = 'Stop'
$Payload = (Resolve-Path -LiteralPath $Payload).Path
$tauri = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../desktop/src-tauri')).Path
$triple = 'x86_64-pc-windows-msvc'
$nodePath = Get-Item -LiteralPath $NodeRuntime
$nodeDir = if ($nodePath.PSIsContainer) { $nodePath.FullName } else { $nodePath.DirectoryName }
$nodeLicense = Join-Path $nodeDir 'LICENSE'
if (-not (Test-Path -LiteralPath $nodeLicense -PathType Leaf)) { throw 'The supplied Node runtime must include its upstream LICENSE.' }
$licenseRoot = (New-Item -ItemType Directory -Path (Join-Path $Payload 'third-party-licenses')).FullName
Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $licenseRoot 'Node-LICENSE.txt')

Push-Location $tauri
try {
    $output = & cargo metadata --locked --format-version 1 --filter-platform $triple --no-default-features --features windows-release
    if ($LASTEXITCODE -ne 0) { throw 'Unable to resolve the Windows desktop dependency graph.' }
    $metadata = $output | ConvertFrom-Json -AsHashtable
} finally { Pop-Location }
$nodes = @{}
foreach ($node in $metadata.resolve.nodes) { $nodes[$node.id] = $node }
$pending = [Collections.Generic.Stack[string]]::new()
$runtimeIDs = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$pending.Push($metadata.resolve.root)
while ($pending.Count -gt 0) {
    $id = $pending.Pop()
    if (-not $runtimeIDs.Add($id)) { continue }
    foreach ($dependency in $nodes[$id].deps) {
        if ($dependency.dep_kinds.Where({ $null -eq $_.kind }).Count -gt 0) { $pending.Push($dependency.pkg) }
    }
}
$rust = @(
    $metadata.packages | Where-Object { $_.source -and $runtimeIDs.Contains($_.id) } | Sort-Object name, version |
        ForEach-Object {
            $crate = $_
            $directory = Split-Path -LiteralPath $crate.manifest_path
            $identifier = "$($crate.name)-$($crate.version)"
            $texts = @(Get-ChildItem -LiteralPath $directory -File | Where-Object Name -Match '^(LICENSE|LICENCE|COPYING|NOTICE)([-_.].*|$)')
            if ($crate.license_file) {
                $specified = Get-Item -LiteralPath (Join-Path $directory $crate.license_file)
                if ($specified.PSIsContainer) { throw "Invalid Rust license file for $identifier." }
                $texts += $specified
            }
            if (-not $crate.license -and -not $texts) { throw "Missing Rust license metadata for $identifier." }
            $collected = @(foreach ($text in $texts | Sort-Object Name -Unique) {
                $relative = "third-party-licenses/rust/$identifier/$($text.Name)"
                $destination = Join-Path $Payload $relative
                $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
                Copy-Item -LiteralPath $text.FullName -Destination $destination
                $relative
            })
            [ordered]@{ name = $crate.name; version = $crate.version; source = $crate.source; license = $crate.license; notices = $collected }
        }
)

$go = [ordered]@{}
foreach ($name in 'vetra-sidecar.exe', 'cli/vetra.exe') {
    $info = & go version -m (Join-Path $Payload $name)
    if ($LASTEXITCODE -ne 0 -or -not $info) { throw "Cannot inspect Go build metadata for $name." }
    $modules = @($info | Where-Object { $_ -match '^\s+dep\s+' } | ForEach-Object {
        $fields = $_.Trim() -split "`t"
        [ordered]@{ module = $fields[1]; version = $fields[2]; checksum = $fields[3] }
    })
    $go[$name] = [ordered]@{ toolchain = ($info[0] -split ':\s+')[-1]; modules = $modules }
}
$bundledNode = Join-Path $Payload 'agent-host/runtime/node.exe'
$nodeVersion = & $bundledNode --version
if ($LASTEXITCODE -ne 0) { throw 'Bundled Node did not report its version.' }
$assistant = [IO.File]::ReadAllText((Join-Path $Payload 'agent-host/package.json')) | ConvertFrom-Json -AsHashtable
$media = [IO.File]::ReadAllText((Join-Path $Payload 'media-runtime/manifest.json')) | ConvertFrom-Json -AsHashtable
$inventory = [ordered]@{
    format = 1; platform = 'windows-amd64'; rustTarget = $triple; rustRuntime = $rust; goExecutables = $go
    node = [ordered]@{ version = $nodeVersion; path = 'agent-host/runtime/node.exe'; notice = 'third-party-licenses/Node-LICENSE.txt' }
    assistant = [ordered]@{ version = $assistant.version; directDependencies = $assistant.dependencies; lock = 'agent-host/bun.lock' }
    media = [ordered]@{ version = $media.version; manifest = 'media-runtime/manifest.json'; notice = 'media-runtime/LICENSE' }
}
$inventory | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $Payload 'vetra-dependencies.json') -Encoding utf8NoBOM
