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
    throw 'Refusing to use a Windows staging path outside the release staging directory in dist.'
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

    New-Item -ItemType Directory -Path $toolRoot -Force | Out-Null
    Invoke-OurHomeCommand -FilePath 'dotnet' -ArgumentList @(
        'tool', 'install', '--tool-path', $toolRoot, 'vpk', '--version', $vpkVersion,
        '--ignore-failed-sources'
    ) -FailureMessage "Unable to install pinned Velopack CLI v$vpkVersion into temporary staging"
    $vpk = Join-Path $toolRoot 'vpk.exe'
    if (-not (Test-Path -LiteralPath $vpk -PathType Leaf)) { throw 'Pinned Velopack CLI executable was not installed.' }

    $sdkProject = Join-Path $toolRoot 'velopack-host-sdk.csproj'
    $restorePackages = Join-Path $toolRoot '.nuget'
    $projectText = @'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net472</TargetFramework></PropertyGroup>
  <ItemGroup><PackageReference Include="Velopack" Version="1.3.39-g8d2844f" /></ItemGroup>
</Project>
'@
    [IO.File]::WriteAllText($sdkProject, $projectText, [Text.UTF8Encoding]::new($false))
    Invoke-OurHomeCommand -FilePath 'dotnet' -ArgumentList @('restore', $sdkProject, '--packages', $restorePackages) `
        -FailureMessage "Unable to restore the pinned Velopack $vpkVersion .NET Framework SDK into local release staging"
    $sdkAssembly = Join-Path $restorePackages "velopack\$vpkVersion\lib\net472\Velopack.dll"
    $jsonAssembly = Join-Path $restorePackages 'newtonsoft.json\13.0.4\lib\net45\Newtonsoft.Json.dll'
    if (-not (Test-Path -LiteralPath $sdkAssembly -PathType Leaf) -or -not (Test-Path -LiteralPath $jsonAssembly -PathType Leaf)) {
        throw 'Pinned Velopack .NET Framework SDK dependencies were not restored into local staging.'
    }

    Push-Location $context.Root
    try {
        $oldVelopackAssembly = $env:OURHOME_VELOPACK_SDK_ASSEMBLY
        $oldNewtonsoftAssembly = $env:OURHOME_NEWTONSOFT_ASSEMBLY
        try {
            $env:OURHOME_VELOPACK_SDK_ASSEMBLY = $sdkAssembly
            $env:OURHOME_NEWTONSOFT_ASSEMBLY = $jsonAssembly
            Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'desktop:build:windows') -FailureMessage 'Windows x64 host build failed'
        }
        finally {
            $env:OURHOME_VELOPACK_SDK_ASSEMBLY = $oldVelopackAssembly
            $env:OURHOME_NEWTONSOFT_ASSEMBLY = $oldNewtonsoftAssembly
        }
    }
    finally {
        Pop-Location
    }

    $hostOutputs = @(Get-ChildItem -LiteralPath $payloadRoot -Force | Where-Object { [IO.Path]::GetFullPath($_.FullName) -ine [IO.Path]::GetFullPath($toolRoot) })
    if ($hostOutputs.Count -eq 0) { throw 'Windows host build produced no payload files.' }
    New-Item -ItemType Directory -Path $appPayload | Out-Null
    foreach ($item in $hostOutputs) {
        if ([IO.Path]::GetFullPath($item.FullName) -cne [IO.Path]::GetFullPath($appPayload)) {
            Move-Item -LiteralPath $item.FullName -Destination $appPayload
        }
    }
    Assert-OurHomeWindowsPayload -PayloadDirectory $appPayload | Out-Null

    New-Item -ItemType Directory -Path $velopackRoot -Force | Out-Null
    Invoke-OurHomeCommand -FilePath $vpk -ArgumentList @(
        'pack', '--packId', $context.WindowsPackageId, '--packVersion', $context.Version,
        '--packTitle', 'Homie', '--packDir', $appPayload, '--mainExe', 'OurHome.exe', '--runtime', 'win-x64',
        '--channel', $context.WindowsChannel, '--outputDir', $velopackRoot, '--delta', 'None', '--noInst'
    ) -FailureMessage 'Velopack packaging failed'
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

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $portableBytes = (Get-Item -LiteralPath $context.WindowsZipPath).Length
    $portableLimit = 60MB
    if ($portableBytes -gt $portableLimit) {
        throw "Windows portable ZIP exceeds the 60 MiB limit ($portableBytes bytes)."
    }
    $portableArchive = [IO.Compression.ZipFile]::OpenRead($context.WindowsZipPath)
    try {
        $inventory = @($portableArchive.Entries | Where-Object { -not $_.FullName.EndsWith('/') } | ForEach-Object {
            $prefix = ($_.FullName.Replace('\', '/') -split '/', 2)[0]
            if ($_.FullName.Contains('/')) { $prefix } else { 'root' }
        } | Group-Object | Sort-Object Name | ForEach-Object {
            $component = $_.Name
            $bytes = [long]0
            foreach ($entry in $portableArchive.Entries) {
                $normalized = $entry.FullName.Replace('\', '/')
                $entryPrefix = ($normalized -split '/', 2)[0]
                $entryComponent = if ($normalized.Contains('/')) { $entryPrefix } else { 'root' }
                if ($entryComponent -ceq $component -and -not $entry.FullName.EndsWith('/')) { $bytes += $entry.CompressedLength }
            }
            [pscustomobject]@{ Component = $component; CompressedBytes = $bytes }
        })
    }
    finally { $portableArchive.Dispose() }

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
    Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @(
        '-NoProfile', '-File', (Join-Path $context.Root 'scripts\test-windows-host-smoke.ps1'),
        '-PortableZip', $context.WindowsZipPath
    ) -FailureMessage 'Packaged Windows host loopback/startup/shutdown smoke failed'

    Write-Output "Built Homie Windows x64 artifacts for $($context.Version) using Velopack $vpkVersion."
    Write-Output "Portable ZIP: $($context.WindowsZipPath)"
    Write-Output "Portable ZIP size: $portableBytes bytes (limit $portableLimit bytes)."
    foreach ($row in $inventory) { Write-Output "ZIP component $($row.Component): $($row.CompressedBytes) compressed bytes." }
    Write-Output "Full package: $($context.WindowsPackagePath)"
    Write-Output "Update feed: $($context.WindowsFeedPath)"
}
finally {
    if (Test-Path -LiteralPath $resolvedPayload) {
        $resolved = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $resolvedPayload).Path)
        if ($resolved -cne $resolvedPayload -or -not $resolved.StartsWith($distPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Refusing to remove a Windows staging path outside the validated release staging directory in dist.'
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
