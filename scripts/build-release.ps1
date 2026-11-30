[CmdletBinding()]
param([switch]$ValidateOnly)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$context = Get-OurHomeReleaseContext

if ($ValidateOnly) {
    $tools = Get-OurHomeAndroidTools
    $windowsTools = Get-OurHomeWindowsBuildTools
    Write-Output "Release build prerequisites are valid for OurHome $($context.Version) (versionCode $($context.VersionCode))."
    Write-Output "Windows build prerequisites: Node.js $($windowsTools.NodeArchitecture), .NET SDK $($windowsTools.DotnetSdk8)."
    Write-Output "Build output: $($context.ApkPath)"
    return
}

$commit = Assert-OurHomeReleaseSourceState -Context $context
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
$worktreePath = Join-Path $tempRoot ("ourhome-release-build-" + [guid]::NewGuid().ToString('N'))
$resolvedWorktree = [IO.Path]::GetFullPath($worktreePath)
$tempPrefix = $tempRoot + [IO.Path]::DirectorySeparatorChar
if (-not $resolvedWorktree.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Refusing to create a release worktree outside the system temporary directory.'
}
if (Test-Path -LiteralPath $resolvedWorktree) {
    throw 'The generated temporary release worktree path already exists.'
}

$worktreeCreationAttempted = $false
Push-Location $context.Root
try {
    $worktreeCreationAttempted = $true
    Invoke-OurHomeCommand -FilePath 'git' -ArgumentList @('-C', $context.Root, 'worktree', 'add', '--detach', $worktreePath, $commit) -FailureMessage 'Unable to create an isolated release worktree'

    $buildContext = [pscustomobject]@{
        Root = $worktreePath
        Version = $context.Version
        VersionCode = $context.VersionCode
        Tag = $context.Tag
        ApkPath = Join-Path $worktreePath 'dist\ourhome-universal.apk'
        ManifestPath = Join-Path $worktreePath 'dist\android-update.json'
        WindowsPackageId = $context.WindowsPackageId
        WindowsChannel = $context.WindowsChannel
        WindowsZipPath = Join-Path $worktreePath 'dist\OurHome-Windows-x64.zip'
        WindowsPackagePath = Join-Path $worktreePath "dist\ourhome-$($context.Version)-win-x64-full.nupkg"
        WindowsFeedPath = Join-Path $worktreePath 'dist\releases.win-x64.json'
        ChecksumPath = Join-Path $worktreePath 'dist\SHA256SUMS.txt'
    }

    Write-Output "Building release in an isolated worktree at $worktreePath."
    Push-Location $worktreePath
    try {
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('ci', '--no-audit', '--no-fund') -FailureMessage 'Dependency installation failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'lint') -FailureMessage 'Lint failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('test') -FailureMessage 'Tests failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $worktreePath 'scripts\test-release-versioning.ps1')) -FailureMessage 'Release versioning tests failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $worktreePath 'scripts\test-release-manifest.ps1')) -FailureMessage 'Android release manifest tests failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $worktreePath 'scripts\test-release-windows.ps1')) -FailureMessage 'Windows release artifact tests failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'android:apk', '--', 'release') -FailureMessage 'Signed universal APK build failed in isolated worktree'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $worktreePath 'scripts\build-windows.ps1')) -FailureMessage 'Windows x64 release build failed in isolated worktree'
    }
    finally {
        Pop-Location
    }

    $tools = Get-OurHomeAndroidTools
    $metadata = Assert-OurHomeReleaseApk -Context $buildContext -AndroidTools $tools
    $manifest = New-OurHomeUpdateManifest -Context $buildContext -AndroidTools $tools
    Assert-OurHomeUpdateManifest -ManifestPath $buildContext.ManifestPath -ApkPath $buildContext.ApkPath -Context $buildContext -AndroidTools $tools | Out-Null
    Assert-OurHomeVelopackAssets -Context $buildContext
    Write-OurHomeReleaseChecksums -Context $buildContext
    $checksums = Assert-OurHomeSha256File -ChecksumPath $buildContext.ChecksumPath -Context $buildContext

    New-Item -ItemType Directory -Path (Split-Path -Parent $context.ApkPath) -Force | Out-Null
    Copy-Item -LiteralPath $buildContext.ApkPath -Destination $context.ApkPath -Force
    Copy-Item -LiteralPath $buildContext.ManifestPath -Destination $context.ManifestPath -Force
    Copy-Item -LiteralPath $buildContext.WindowsZipPath -Destination $context.WindowsZipPath -Force
    Copy-Item -LiteralPath $buildContext.WindowsPackagePath -Destination $context.WindowsPackagePath -Force
    Copy-Item -LiteralPath $buildContext.WindowsFeedPath -Destination $context.WindowsFeedPath -Force
    Copy-Item -LiteralPath $buildContext.ChecksumPath -Destination $context.ChecksumPath -Force

    Assert-OurHomeUpdateManifest -ManifestPath $context.ManifestPath -ApkPath $context.ApkPath -Context $context -AndroidTools $tools | Out-Null
    Assert-OurHomeVelopackAssets -Context $context
    $copiedChecksums = Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -Context $context

    Write-Output "Built and verified OurHome $($metadata.VersionName) (versionCode $($metadata.VersionCode)) from $commit."
    Write-Output "APK signer SHA-256: $($metadata.SignerSha256Digests -join ',')"
    Write-Output "APK: $($context.ApkPath)"
    Write-Output "Update catalog: $($context.ManifestPath)"
    Write-Output "Windows ZIP: $($context.WindowsZipPath)"
    Write-Output "Windows full package: $($context.WindowsPackagePath)"
    Write-Output "Windows feed: $($context.WindowsFeedPath)"
    Write-Output "APK SHA-256: $($copiedChecksums.Hashes['ourhome-universal.apk'])"
    Write-Output "Catalog SHA-256: $($copiedChecksums.Hashes['android-update.json'])"
    Write-Output "Checksums: $($context.ChecksumPath)"
    Write-Output "Build worktree asset count: $($checksums.Hashes.Count)"
}
finally {
    Pop-Location
    if ($worktreeCreationAttempted) {
        $worktreeEntries = @(& git -C $context.Root worktree list --porcelain 2>&1)
        if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect temporary release worktrees during cleanup.' }
        $registeredPaths = @(
            $worktreeEntries |
                Where-Object { $_.StartsWith('worktree ', [StringComparison]::Ordinal) } |
                ForEach-Object { Get-OurHomeWorktreeComparisonPath -Path $_.Substring(9) }
        )
        $comparisonPath = Get-OurHomeWorktreeComparisonPath -Path $resolvedWorktree
        if ($registeredPaths -ccontains $comparisonPath) {
            Invoke-OurHomeCommand -FilePath 'git' -ArgumentList @('-C', $context.Root, 'worktree', 'remove', '--force', $resolvedWorktree) -FailureMessage 'Unable to remove the isolated release worktree'
        }
        elseif (Test-Path -LiteralPath $resolvedWorktree) {
            $orphanPath = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $resolvedWorktree).Path)
            if ($orphanPath -cne $resolvedWorktree -or -not $orphanPath.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
                throw 'Refusing to remove an orphan outside the validated temporary release path.'
            }
            Remove-Item -LiteralPath $orphanPath -Recurse -Force
        }
    }
}
