[CmdletBinding()]
param([switch]$ValidateOnly)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$context = Get-OurHomeReleaseContext
Assert-OurHomeReleaseSigningEnvironment

if ($ValidateOnly) {
    $tools = Get-OurHomeAndroidTools
    Write-Output "Release build prerequisites are valid for OurHome $($context.Version) (versionCode $($context.VersionCode))."
    Write-Output "Build output: $($context.ApkPath)"
    return
}

Push-Location $context.Root
try {
    Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('ci', '--no-audit', '--no-fund') -FailureMessage 'Dependency installation failed'
    Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'lint') -FailureMessage 'Lint failed'
    Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('test') -FailureMessage 'Tests failed'
    Invoke-OurHomeCommand -FilePath 'npm' -ArgumentList @('run', 'android:apk', '--', 'release') -FailureMessage 'Signed universal APK build failed'

    $tools = Get-OurHomeAndroidTools
    $metadata = Assert-OurHomeReleaseApk -Context $context -AndroidTools $tools
    $manifest = New-OurHomeUpdateManifest -Context $context -AndroidTools $tools
    Assert-OurHomeUpdateManifest -ManifestPath $context.ManifestPath -ApkPath $context.ApkPath -Context $context -AndroidTools $tools | Out-Null
    Write-OurHomeReleaseChecksums -Context $context
    $checksums = Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -ApkPath $context.ApkPath -ManifestPath $context.ManifestPath

    Write-Output "Built and verified OurHome $($metadata.VersionName) (versionCode $($metadata.VersionCode))."
    Write-Output "APK signer SHA-256: $($metadata.SignerSha256Digests -join ',')"
    Write-Output "APK: $($context.ApkPath)"
    Write-Output "Update catalog: $($context.ManifestPath)"
    Write-Output "APK SHA-256: $($checksums.ApkSha256)"
    Write-Output "Catalog SHA-256: $($checksums.ManifestSha256)"
    Write-Output "Checksums: $($context.ChecksumPath)"
}
finally {
    Pop-Location
}
