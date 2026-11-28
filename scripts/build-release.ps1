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
    Write-OurHomeReleaseChecksums -Context $context
    $checksum = Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -ApkPath $context.ApkPath

    Write-Output "Built and verified OurHome $($metadata.VersionName) (versionCode $($metadata.VersionCode))."
    Write-Output "APK signer SHA-256: $($metadata.SignerSha256)"
    Write-Output "APK: $($context.ApkPath)"
    Write-Output "SHA-256: $checksum"
    Write-Output "Checksums: $($context.ChecksumPath)"
}
finally {
    Pop-Location
}
