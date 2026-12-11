param([Parameter(Mandatory)][string] $PluginRoot)

$directories = Get-ChildItem -LiteralPath $PluginRoot -Directory -ErrorAction Stop
$expected = @($directories | Where-Object {
    Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json') -PathType Leaf
} | ForEach-Object { "$($_.Name).vetra-plugin" } | Sort-Object)
if ($expected.Count -eq 0) { throw 'No official plugin manifests found.' }

$archives = @(Get-ChildItem -LiteralPath $PluginRoot -File -Filter '*.vetra-plugin' -ErrorAction Stop)
$actual = @($archives.Name | Where-Object { $_ })
$missing = @($expected | Where-Object { $_ -cnotin $actual })
$extra = @($actual | Where-Object { $_ -cnotin $expected })
if ($missing.Count -or $extra.Count) {
    throw "Official plugin archives do not match the manifests. Missing: [$($missing -join ', ')]. Unexpected: [$($extra -join ', ')]. Remove obsolete archives and rerun plugin-packages/build-packages.sh."
}

$archives | Sort-Object Name | ForEach-Object { $_.FullName }
