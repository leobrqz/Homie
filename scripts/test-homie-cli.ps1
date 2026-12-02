$ErrorActionPreference = 'Stop'

$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$tempPrefix = [IO.Path]::GetFullPath($env:TEMP).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$testRoot = Join-Path $env:TEMP ('OurHome homie package test ' + [guid]::NewGuid().ToString('N'))
$packageRoot = Join-Path $testRoot 'portable package with spaces'
$resourceApp = Join-Path $packageRoot 'resources\app'
$serverOutput = Join-Path $resourceApp 'dist\server'
$sharedOutput = Join-Path $resourceApp 'dist\shared'
$runtimeOutput = Join-Path $packageRoot 'resources\runtime'
$moduleLink = Join-Path $resourceApp 'node_modules'
$originalPath = $env:PATH
$originalLocalAppData = $env:LOCALAPPDATA
$originalApiUrl = $env:OURHOME_API_URL

try {
    if (-not (Test-Path -LiteralPath (Join-Path $repositoryRoot 'dist\server\cli.js'))) {
        throw 'Build the application before running the packaged homie smoke test.'
    }

    New-Item -ItemType Directory -Path $serverOutput, $sharedOutput, $runtimeOutput -Force | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $repositoryRoot 'dist\server') | Copy-Item -Destination $serverOutput -Recurse -Force
    Get-ChildItem -LiteralPath (Join-Path $repositoryRoot 'dist\shared') | Copy-Item -Destination $sharedOutput -Recurse -Force
    New-Item -ItemType Junction -Path $moduleLink -Target (Join-Path $repositoryRoot 'node_modules') | Out-Null

    $nodeRuntime = Join-Path $repositoryRoot 'node_modules\node-win-x64\bin\node.exe'
    if (-not (Test-Path -LiteralPath $nodeRuntime)) { throw 'The Windows x64 Node runtime was not found in node_modules.' }
    New-Item -ItemType HardLink -Path (Join-Path $runtimeOutput 'node.exe') -Target $nodeRuntime | Out-Null

    $shim = @(
        '@echo off'
        'setlocal'
        'set "OURHOME_HOMIE_DIR=%~dp0"'
        'if not exist "%OURHOME_HOMIE_DIR%resources\runtime\node.exe" ('
        '  echo OurHome CLI package is incomplete. Reinstall the current portable package. 1>&2'
        '  exit /b 6'
        ')'
        '"%OURHOME_HOMIE_DIR%resources\runtime\node.exe" "%OURHOME_HOMIE_DIR%resources\app\dist\server\cli.js" %*'
        'exit /b %ERRORLEVEL%'
        ''
    )
    Set-Content -LiteralPath (Join-Path $packageRoot 'homie.cmd') -Value $shim -Encoding ASCII

    $env:LOCALAPPDATA = Join-Path $testRoot 'local data'
    New-Item -ItemType Directory -Path $env:LOCALAPPDATA -Force | Out-Null
    $env:PATH = $packageRoot + ';' + $originalPath

    $help = & cmd.exe /d /c 'homie --help' 2>&1
    $helpExitCode = $LASTEXITCODE
    if ($helpExitCode -ne 0 -or ($help -join [Environment]::NewLine) -notmatch 'Grupos:') {
        throw "PATH shim --help failed (exit $helpExitCode): $($help -join ' ')"
    }

    $env:OURHOME_API_URL = 'http://127.0.0.1:1'
    $offline = & cmd.exe /d /c 'homie status --json' 2>&1
    $offlineExitCode = $LASTEXITCODE
    if ($offlineExitCode -ne 3 -or ($offline -join [Environment]::NewLine) -notmatch '"connected": false') {
        throw "PATH shim offline status failed (exit $offlineExitCode): $($offline -join ' ')"
    }

    $payload = '{"description":"Leite (2 caixas)","quantity":"2"}'
    $payloadBase64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload))
    $base64Offline = & cmd.exe /d /c "homie compras shopping.create --data-base64 $payloadBase64 --idempotency-key homie-offline-b64-001 --json" 2>&1
    $base64OfflineExitCode = $LASTEXITCODE
    if ($base64OfflineExitCode -ne 3) {
        throw "PATH shim did not parse UTF-8 Base64 JSON before detecting the offline host (exit $base64OfflineExitCode): $($base64Offline -join ' ')"
    }

    Write-Output 'Portable homie CLI smoke passed: PATH resolution across spaces, offline --help, JSON/Base64 argument parsing, and offline exit code 3.'
}
finally {
    $env:PATH = $originalPath
    if ($null -eq $originalLocalAppData) { Remove-Item Env:LOCALAPPDATA -ErrorAction SilentlyContinue } else { $env:LOCALAPPDATA = $originalLocalAppData }
    if ($null -eq $originalApiUrl) { Remove-Item Env:OURHOME_API_URL -ErrorAction SilentlyContinue } else { $env:OURHOME_API_URL = $originalApiUrl }

    if (Test-Path -LiteralPath $testRoot) {
        $resolvedRoot = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $testRoot).Path)
        if (-not $resolvedRoot.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to remove homie test files outside TEMP: $resolvedRoot"
        }
        if (Test-Path -LiteralPath $moduleLink) { [IO.Directory]::Delete($moduleLink, $false) }
        Remove-Item -LiteralPath $resolvedRoot -Recurse -Force
    }
}
