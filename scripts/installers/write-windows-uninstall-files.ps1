param(
    [Parameter(Mandatory)][string[]] $Paths,
    [Parameter(Mandatory)][string] $OutputPath
)

$directories = @{ '' = [System.Collections.Generic.List[string]]::new() }
foreach ($path in $Paths) {
    $segments = $path -split '[/\\]'
    foreach ($segment in $segments) {
        if ($segment -match '^[ ]|[. ]$|[\x00-\x1f<>:"|?*$]' -or $segment -eq '') {
            throw "Invalid Windows installer component path: $path"
        }
    }

    $directory = ''
    for ($index = 0; $index -lt $segments.Length - 1; $index++) {
        $directory = (@($directory, $segments[$index]) -ne '') -join '\'
        if (-not $directories.ContainsKey($directory)) {
            $directories[$directory] = [System.Collections.Generic.List[string]]::new()
        }
    }
    $directories[$directory].Add($segments[-1])
}

# Emit deepest directories first so RMDir can remove parents that become empty.
$commands = foreach ($directory in ($directories.Keys | Sort-Object { $_.Length } -Descending)) {
    $fullPath = if ($directory) { '$CleanDir\' + $directory } else { '$CleanDir' }
    '  StrCpy $0 "{0}"' -f $fullPath
    '  Call un.CheckCleanupDirectory'
    '  ${If} $0 == 1'
    foreach ($name in ($directories[$directory] | Sort-Object -Unique)) {
        '    Delete "{0}\{1}"' -f $fullPath, $name
    }
    if ($directory) { '    RMDir "{0}"' -f $fullPath }
    '  ${EndIf}'
}
Set-Content -LiteralPath $OutputPath -Value $commands -Encoding utf8NoBOM
