[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$context = Get-OurHomeReleaseContext
$distRoot = Join-Path $context.Root 'dist'
$payloadRoot = Join-Path $distRoot 'windows-host'
$appPayload = Join-Path $payloadRoot 'payload'
$velopackRoot = Join-Path $payloadRoot 'velopack'
$toolRoot = Join-Path $payloadRoot '.vpk-tool'
$portableZip = Join-Path $velopackRoot "$($context.WindowsPackageId)-$($context.WindowsChannel)-Portable.zip"
$vpkVersion = '1.3.39-g8d2844f'

New-Item -ItemType Directory -Path $distRoot -Force | Out-Null
$resolvedDist = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $distRoot).Path)
$resolvedPayload = [IO.Path]::GetFullPath($payloadRoot)
$distPrefix = $resolvedDist.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if (-not $resolvedPayload.StartsWith($distPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Refusing to use a Windows staging path outside the worktree dist directory.'
}

if (Test-Path -LiteralPath $resolvedPayload) {
    Remove-Item -LiteralPath $resolvedPayload -Recurse -Force
}
New-Item -ItemType Directory -Path $resolvedPayload | Out-Null

try {
    $sdks = @(& dotnet --list-sdks 2>&1)
    if ($LASTEXITCODE -ne 0 -or @($sdks | Where-Object { $_ -match '^8\.' }).Count -eq 0) {
        throw 'Building Velopack assets requires the .NET 8 SDK. Install it; the script will not install or update a global tool.'
    }

    Push-Location $context.Root
    try {
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'desktop:build:windows') -FailureMessage 'Windows x64 host build failed'
    }
    finally {
        Pop-Location
    }

    $hostOutputs = @(Get-ChildItem -LiteralPath $payloadRoot -Force)
    if ($hostOutputs.Count -eq 0) { throw 'Windows host build produced no payload files.' }
    New-Item -ItemType Directory -Path $appPayload | Out-Null
    foreach ($item in $hostOutputs) {
        if ([IO.Path]::GetFullPath($item.FullName) -cne [IO.Path]::GetFullPath($appPayload)) {
            Move-Item -LiteralPath $item.FullName -Destination $appPayload
        }
    }
    Assert-OurHomeWindowsPayload -PayloadDirectory $appPayload | Out-Null

    New-Item -ItemType Directory -Path $toolRoot -Force | Out-Null
    Invoke-OurHomeCommand -FilePath 'dotnet' -ArgumentList @(
        'tool', 'install', '--tool-path', $toolRoot, 'vpk', '--version', $vpkVersion,
        '--ignore-failed-sources'
    ) -FailureMessage "Unable to install pinned Velopack CLI v$vpkVersion into temporary staging"
    $vpk = Join-Path $toolRoot 'vpk.exe'
    if (-not (Test-Path -LiteralPath $vpk -PathType Leaf)) { throw 'Pinned Velopack CLI executable was not installed.' }

    New-Item -ItemType Directory -Path $velopackRoot -Force | Out-Null
    Invoke-OurHomeCommand -FilePath $vpk -ArgumentList @(
        'pack', '--packId', $context.WindowsPackageId, '--packVersion', $context.Version,
        '--packDir', $appPayload, '--mainExe', 'OurHome.exe', '--runtime', 'win-x64',
        '--channel', $context.WindowsChannel, '--outputDir', $velopackRoot, '--delta', 'None', '--noInst'
    ) -FailureMessage 'Velopack packaging failed'
    Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @(
        '-NoProfile', '-File', (Join-Path $context.Root 'scripts\validate-windows-update.ps1'),
        '-PayloadDirectory', $appPayload, '-VpkPath', $vpk
    ) -FailureMessage 'Local Velopack v1-to-v2 update validation failed'

    $feed = Join-Path $velopackRoot 'releases.win-x64.json'
    $expectedPackageName = Split-Path -Leaf $context.WindowsPackagePath
    $packages = @(Get-ChildItem -LiteralPath $velopackRoot -File -Filter '*.nupkg')
    if ($packages.Count -ne 1 -or $packages[0].Name -cne $expectedPackageName) {
        throw "Velopack must produce exactly one Full package named $expectedPackageName."
    }
    $expectedOutputNames = @(
        (Split-Path -Leaf $portableZip),
        $expectedPackageName,
        'releases.win-x64.json',
        'assets.win-x64.json',
        'RELEASES-win-x64'
    )
    $actualOutputNames = @(Get-ChildItem -LiteralPath $velopackRoot -File | ForEach-Object { $_.Name })
    $actualOutputSet = (@($actualOutputNames | Sort-Object) -join "`n")
    $expectedOutputSet = (@($expectedOutputNames | Sort-Object) -join "`n")
    if ($actualOutputSet -cne $expectedOutputSet) {
        throw 'Velopack output must contain only the Portable ZIP, one Full package, and its feed sidecars; installer output is not allowed.'
    }

    Copy-Item -LiteralPath $portableZip -Destination $context.WindowsZipPath -Force
    Copy-Item -LiteralPath $packages[0].FullName -Destination $context.WindowsPackagePath -Force
    Copy-Item -LiteralPath $feed -Destination $context.WindowsFeedPath -Force

    $validationContext = [pscustomobject]@{
        Version = $context.Version
        WindowsPackageId = $context.WindowsPackageId
        WindowsChannel = $context.WindowsChannel
        WindowsZipPath = $context.WindowsZipPath
        WindowsPackagePath = $context.WindowsPackagePath
        WindowsFeedPath = $context.WindowsFeedPath
    }
    Assert-OurHomeWindowsPayload -PayloadDirectory $appPayload | Out-Null
    Assert-OurHomeVelopackAssets -Context $validationContext

    Write-Output "Built OurHome Windows x64 artifacts for $($context.Version) using Velopack $vpkVersion."
    Write-Output "Portable ZIP: $($context.WindowsZipPath)"
    Write-Output "Full package: $($context.WindowsPackagePath)"
    Write-Output "Update feed: $($context.WindowsFeedPath)"
}
finally {
    if (Test-Path -LiteralPath $resolvedPayload) {
        $resolved = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $resolvedPayload).Path)
        if ($resolved -cne $resolvedPayload -or -not $resolved.StartsWith($distPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Refusing to remove a Windows staging path outside the validated worktree dist directory.'
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
