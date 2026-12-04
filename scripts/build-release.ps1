[CmdletBinding()]
param(
    [switch]$ValidateOnly,
    [switch]$SkipVerifiedChecks
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$context = Get-OurHomeReleaseContext
$androidTools = Get-OurHomeAndroidTools
$windowsTools = Get-OurHomeWindowsBuildTools

if (-not (Test-Path -LiteralPath (Join-Path $context.Root 'node_modules') -PathType Container)) {
    throw 'Project dependencies are missing. Install them with npm install before building; the release script does not reinstall dependencies.'
}

if ($ValidateOnly) {
    Write-Output "Release build prerequisites are valid for Homie $($context.Version) (versionCode $($context.VersionCode))."
    Write-Output "Windows build prerequisites: Node.js $($windowsTools.NodeArchitecture), .NET SDK $($windowsTools.DotnetSdk8)."
    Write-Output "Build output: $($context.ApkPath)"
    return
}

Push-Location $context.Root
try {
    if ($SkipVerifiedChecks) {
        Write-Output 'Reusing prior verified lint and test checks for already tested app code.'
    }
    else {
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'lint') -FailureMessage 'Lint failed'
        Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('test') -FailureMessage 'Tests failed'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $context.Root 'scripts\test-release-versioning.ps1')) -FailureMessage 'Release versioning tests failed'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $context.Root 'scripts\test-release-manifest.ps1')) -FailureMessage 'Android release manifest tests failed'
        Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $context.Root 'scripts\test-release-windows.ps1')) -FailureMessage 'Windows release artifact tests failed'
    }
    Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'android:apk', '--', 'release') -FailureMessage 'Signed universal APK build failed'
    Invoke-OurHomeCommand -FilePath 'powershell' -ArgumentList @('-NoProfile', '-File', (Join-Path $context.Root 'scripts\build-windows.ps1')) -FailureMessage 'Windows x64 release build failed'
}
finally {
    Pop-Location
}

$metadata = Assert-OurHomeReleaseApk -Context $context -AndroidTools $androidTools
New-OurHomeUpdateManifest -Context $context -AndroidTools $androidTools | Out-Null
Assert-OurHomeUpdateManifest -ManifestPath $context.ManifestPath -ApkPath $context.ApkPath -Context $context -AndroidTools $androidTools | Out-Null
Assert-OurHomeVelopackAssets -Context $context
Write-OurHomeReleaseChecksums -Context $context
$checksums = Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -Context $context

Write-Output "Built and verified Homie $($metadata.VersionName) (versionCode $($metadata.VersionCode)) in the current checkout."
Write-Output "APK signer SHA-256: $($metadata.SignerSha256Digests -join ',')"
Write-Output "APK: $($context.ApkPath)"
Write-Output "Update catalog: $($context.ManifestPath)"
Write-Output "Windows ZIP: $($context.WindowsZipPath)"
Write-Output "Windows full package: $($context.WindowsPackagePath)"
Write-Output "Windows feed: $($context.WindowsFeedPath)"
Write-Output "APK SHA-256: $($checksums.Hashes[$context.ApkName])"
Write-Output "Catalog SHA-256: $($checksums.Hashes['android-update.json'])"
Write-Output "Checksums: $($context.ChecksumPath)"
