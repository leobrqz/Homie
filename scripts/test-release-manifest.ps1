$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$checks = 0
function Assert-Equal {
    param($Actual, $Expected, [string]$Message)
    if ($Actual -ne $Expected) { throw "$Message. Expected '$Expected', received '$Actual'." }
    $script:checks++
}

function Assert-Throws {
    param([scriptblock]$Action, [string]$Message)
    $threw = $false
    try { & $Action } catch { $threw = $true }
    if (-not $threw) { throw "$Message. Expected validation to reject the input." }
    $script:checks++
}

$context = Get-OurHomeReleaseContext
$signerB = 'b' * 64
$signerA = 'a' * 64
$badging = @"
package: name='com.ourhome.household' versionCode='$($context.VersionCode)' versionName='$($context.Version)'
sdkVersion:'24'
targetSdkVersion:'36'
native-code: 'arm64-v8a' 'armeabi-v7a' 'x86' 'x86_64'
"@
$signature = @"
V2 Signer: certificate DN: C=US, O=OurHome, CN=Release
V2 Signer: certificate SHA-256 digest: $signerB
V3 Signer: certificate SHA-256 digest: $signerB
V2 Signer: certificate SHA-1 digest: 5a33d5f1a6209bd82d1dab677287e7312543dcf3
Source Stamp Signer: certificate SHA-256 digest: $signerA
"@
$metadata = ConvertFrom-OurHomeApkInspection -BadgingText $badging -SignatureText $signature
$debugSignature = $signature -replace 'CN=Release', 'CN=Android Debug'
$debugMetadata = ConvertFrom-OurHomeApkInspection -BadgingText $badging -SignatureText $debugSignature
$boundedMetadata = ConvertFrom-OurHomeApkInspection -BadgingText ($badging + "`nmaxSdkVersion:'37'") -SignatureText $signature
$legacyMetadata = ConvertFrom-OurHomeApkInspection -BadgingText $badging -SignatureText "Signer #1 certificate SHA-256 digest: $signerA"
$crlfMetadata = ConvertFrom-OurHomeApkInspection -BadgingText ($badging -replace "`n", "`r`n") -SignatureText ($signature -replace "`n", "`r`n")
Assert-Equal $metadata.PackageName 'com.ourhome.household' 'APK package parsing'
Assert-Equal $metadata.MinSdk 24 'APK minSdk parsing'
Assert-Equal $metadata.TargetSdk 36 'APK targetSdk parsing'
Assert-Equal $metadata.MaxSdk $null 'Absent maxSdk must be null'
Assert-Equal ($metadata.Abis -join ',') 'arm64-v8a,armeabi-v7a,x86,x86_64' 'ABI extraction'
Assert-Equal ($metadata.SignerSha256Digests -join ',') $signerB 'Only APK content signer fingerprints are retained'
Assert-Equal $metadata.SignerSha256 $signerB 'Signer continuity baseline excludes the source stamp'
Assert-Equal $debugMetadata.SignerSha256 $signerB 'Signer policy is based on certificate digest, not subject DN'
Assert-Equal $boundedMetadata.MaxSdk 37 'APK maxSdk parsing'
Assert-Equal ($legacyMetadata.SignerSha256Digests -join ',') $signerA 'Legacy Signer #n format remains supported'
Assert-Equal $crlfMetadata.PackageName $metadata.PackageName 'CRLF badging output is parsed'
Assert-Equal ($crlfMetadata.SignerSha256Digests -join ',') $signerB 'CRLF signature output is parsed'

$tempApk = [IO.Path]::GetTempFileName()
try {
    [IO.File]::WriteAllBytes($tempApk, [byte[]]@(0, 1, 2, 3, 255))
    $manifest = New-OurHomeUpdateManifestData -Metadata $metadata -ApkPath $tempApk
    Assert-Throws { New-OurHomeUpdateManifestData -Metadata $boundedMetadata -ApkPath $tempApk } 'APK maxSdk is rejected by manifest generation'
    $boundedManifest = [pscustomobject]@{ maxSdk = 37 }
    Assert-Throws { Assert-OurHomeUpdateManifestData -Manifest $boundedManifest -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null } 'Manifest maxSdk is rejected'
    $json = $manifest | ConvertTo-Json -Depth 10
    $roundTrip = $json | ConvertFrom-Json
    Assert-Equal $roundTrip.schemaVersion 1 'Manifest schema version'
    Assert-Equal $roundTrip.asset.name 'ourhome-universal.apk' 'Manifest artifact name'
    Assert-Equal $roundTrip.asset.size 5 'Manifest artifact size'
    Assert-Equal $roundTrip.asset.sha256 (Get-FileHash -LiteralPath $tempApk -Algorithm SHA256).Hash.ToLowerInvariant() 'Manifest artifact digest'
    Assert-Equal ($roundTrip.signerSha256 -join ',') $signerB 'Manifest contains APK content signer only'
    Assert-Equal ($roundTrip.abis -join ',') 'arm64-v8a,armeabi-v7a,x86,x86_64' 'Manifest ABI list'
    Assert-Equal $roundTrip.maxSdk $null 'Manifest maxSdk null'
    Assert-OurHomeUpdateManifestData -Manifest $roundTrip -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null
    $checks++

    $badDigest = $json | ConvertFrom-Json
    $badDigest.asset.sha256 = '0' * 64
    Assert-Throws { Assert-OurHomeUpdateManifestData -Manifest $badDigest -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null } 'Manifest digest mismatch'

    $badSize = $json | ConvertFrom-Json
    $badSize.asset.size++
    Assert-Throws { Assert-OurHomeUpdateManifestData -Manifest $badSize -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null } 'Manifest size mismatch'

    $badSigner = $json | ConvertFrom-Json
    $badSigner.signerSha256 = @('0' * 64)
    Assert-Throws { Assert-OurHomeUpdateManifestData -Manifest $badSigner -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null } 'Manifest signer mismatch'

    $badAbis = $json | ConvertFrom-Json
    $badAbis.abis = @('arm64-v8a')
    Assert-Throws { Assert-OurHomeUpdateManifestData -Manifest $badAbis -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null } 'Manifest ABI mismatch'

    $badVersion = $json | ConvertFrom-Json
    $badVersion.versionCode++
    Assert-Throws { Assert-OurHomeUpdateManifestData -Manifest $badVersion -Metadata $metadata -ApkPath $tempApk -Context $context | Out-Null } 'Manifest version mismatch'
}
finally {
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    $resolvedTemp = [IO.Path]::GetFullPath($tempApk)
    if (-not $resolvedTemp.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Refusing to remove a test file outside the system temp directory.' }
    Remove-Item -LiteralPath $resolvedTemp -Force
}

Write-Output "Release manifest tests passed: $checks checks."
