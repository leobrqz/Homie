[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Version,
    [string]$NotesFile,
    [switch]$Build,
    [switch]$ValidateOnly,
    [switch]$Publish
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$context = Get-OurHomeReleaseContext
if ($ValidateOnly -and ($Publish -or $Build)) { throw '-ValidateOnly cannot be combined with -Build or -Publish.' }
if ($Publish -and (-not $Version -or -not $NotesFile)) {
    throw 'Publishing requires an explicit -Version matching package.json and an external -NotesFile.'
}
if ($Version -and $Version -ne $context.Version) {
    throw "Requested version $Version does not match package.json version $($context.Version)."
}

$notes = $null
if ($NotesFile) {
    $notes = Assert-OurHomeNotesOutsideRepository -NotesFile $NotesFile -RepositoryRoot $context.Root
}

if ($Build) {
    if (-not $PSCmdlet.ShouldProcess($context.ApkPath, 'Run release validation and build the signed APK')) {
        Write-Output 'Local APK build was not run.'
        return
    }
    & (Join-Path $PSScriptRoot 'build-release.ps1')
}

$tools = Get-OurHomeAndroidTools
$metadata = Assert-OurHomeReleaseApk -Context $context -AndroidTools $tools
Assert-OurHomeUpdateManifest -ManifestPath $context.ManifestPath -ApkPath $context.ApkPath -Context $context -AndroidTools $tools | Out-Null
Assert-OurHomeVelopackAssets -Context $context
$checksums = Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -Context $context
$apkHash = $checksums.Hashes['ourhome-universal.apk']
$manifestHash = $checksums.Hashes['android-update.json']
$title = "OurHome $($context.Tag)"

if ($ValidateOnly -or -not $Publish) {
    Write-Output 'Release preflight passed; no GitHub or Git changes were made.'
    Write-Output "Version: $($context.Version) (versionCode $($context.VersionCode))"
    Write-Output "Tag: $($context.Tag)"
    Write-Output "Signer SHA-256: $($metadata.SignerSha256Digests -join ',')"
    Write-Output "APK SHA-256: $apkHash"
    Write-Output "Catalog SHA-256: $manifestHash"
    Write-Output "Windows package ID/channel: $($context.WindowsPackageId)/$($context.WindowsChannel)"
    Write-Output "Windows ZIP SHA-256: $($checksums.Hashes['OurHome-Windows-x64.zip'])"
    if ($ValidateOnly) { Write-Output 'Validation-only mode performs no Git or GitHub operations.' }
    else { Write-Output 'To create or resume a draft and publish it after verification, provide -Version and -NotesFile and re-run with -Publish.' }
    return
}
if (-not $PSCmdlet.ShouldProcess("GitHub release $($context.Tag)", 'Push tag, create or resume draft, upload and publish after verification')) {
    Write-Output "Release plan $($context.Tag) was validated; no GitHub or Git changes were made."
    return
}

Assert-OurHomeReleaseSourceState -Context $context | Out-Null
Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList @('auth', 'status') -FailureMessage 'GitHub CLI authentication is required'
Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList @('repo', 'view', '--json', 'nameWithOwner') -FailureMessage 'GitHub repository could not be resolved'

$priorOutput = & gh release list --limit 1 --exclude-drafts --exclude-pre-releases --json tagName 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect the latest published GitHub release.' }
$priorReleases = @()
if (($priorOutput | Out-String).Trim()) { $priorReleases = @((($priorOutput | Out-String) | ConvertFrom-Json)) }
if ($priorReleases.Count -gt 0) {
    $previousTag = [string]$priorReleases[0].tagName
    $tagMatch = [regex]::Match($previousTag, '^v(.+)$')
    if (-not $tagMatch.Success) { throw 'The latest published release tag is not a versioned OurHome tag.' }
    $previousVersion = ConvertFrom-OurHomeSemVer $tagMatch.Groups[1].Value
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    $verificationRoot = Join-Path $tempRoot ("ourhome-release-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $verificationRoot | Out-Null
    try {
        Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList @('release', 'download', $previousTag, '--pattern', 'ourhome-universal.apk', '--dir', $verificationRoot) -FailureMessage 'Unable to download the previous signed APK'
        $previousApk = Join-Path $verificationRoot 'ourhome-universal.apk'
        $previousMetadata = Get-OurHomeApkMetadata -ApkPath $previousApk -AndroidTools $tools
        if ($previousMetadata.PackageName -ne 'com.ourhome.household' -or $previousMetadata.VersionName -ne $previousVersion.Version) {
            throw "Latest release APK metadata does not match tag $previousTag."
        }
        Assert-OurHomeReleaseVersionIsNewer -CandidateVersion $context.Version -CandidateVersionCode $metadata.VersionCode -PreviousVersion $previousVersion.Version -PreviousVersionCode $previousMetadata.VersionCode
        if (($previousMetadata.SignerSha256Digests -join ',') -cne ($metadata.SignerSha256Digests -join ',')) {
            throw 'Android release signer differs from the latest published APK. Do not rotate the key or publish this artifact.'
        }

        $previousReleaseOutput = & gh release view $previousTag --json assets 2>&1
        if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect assets on the latest published release.' }
        $previousRelease = (($previousReleaseOutput | Out-String) | ConvertFrom-Json)
        $previousWindowsPackage = "ourhome-$($previousVersion.Version)-win-x64-full.nupkg"
        $windowsAssetNames = @('OurHome-Windows-x64.zip', $previousWindowsPackage, 'releases.win-x64.json')
        $presentWindowsAssets = @($previousRelease.assets | Where-Object { $_.name -in $windowsAssetNames } | ForEach-Object { $_.name })
        if ($presentWindowsAssets.Count -gt 0 -and $presentWindowsAssets.Count -ne $windowsAssetNames.Count) {
            throw 'Latest published release has only part of its Windows assets; inspect it before releasing another version.'
        }
        if ($presentWindowsAssets.Count -eq $windowsAssetNames.Count) {
            $expectedPreviousAssetNames = @(
                'ourhome-universal.apk', 'android-update.json', 'SHA256SUMS.txt',
                'OurHome-Windows-x64.zip', $previousWindowsPackage, 'releases.win-x64.json'
            )
            $previousNames = @($previousRelease.assets | ForEach-Object { $_.name })
            if ($previousNames.Count -ne $expectedPreviousAssetNames.Count -or
                @($previousNames | Where-Object { $_ -notin $expectedPreviousAssetNames }).Count -gt 0 -or
                @($expectedPreviousAssetNames | Where-Object { $_ -notin $previousNames }).Count -gt 0) {
                throw 'Latest published cross-platform release does not have the exact expected Android and Windows asset set.'
            }
            Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList @(
                'release', 'download', $previousTag,
                '--pattern', 'android-update.json', '--pattern', 'SHA256SUMS.txt',
                '--pattern', 'OurHome-Windows-x64.zip', '--pattern', $previousWindowsPackage, '--pattern', 'releases.win-x64.json',
                '--dir', $verificationRoot
            ) -FailureMessage 'Unable to download previous cross-platform release assets'
            $previousContext = [pscustomobject]@{
                Root = $context.Root
                Version = $previousVersion.Version
                VersionCode = $previousMetadata.VersionCode
                WindowsPackageId = $context.WindowsPackageId
                WindowsChannel = $context.WindowsChannel
                ApkPath = Join-Path $verificationRoot 'ourhome-universal.apk'
                ManifestPath = Join-Path $verificationRoot 'android-update.json'
                WindowsZipPath = Join-Path $verificationRoot 'OurHome-Windows-x64.zip'
                WindowsPackagePath = Join-Path $verificationRoot $previousWindowsPackage
                WindowsFeedPath = Join-Path $verificationRoot 'releases.win-x64.json'
                ChecksumPath = Join-Path $verificationRoot 'SHA256SUMS.txt'
            }
            Assert-OurHomeUpdateManifest -ManifestPath $previousContext.ManifestPath -ApkPath $previousContext.ApkPath -Context $previousContext -AndroidTools $tools | Out-Null
            Assert-OurHomeHistoricalVelopackAssets -Context $previousContext
            $previousChecksums = Assert-OurHomeSha256File -ChecksumPath $previousContext.ChecksumPath -Context $previousContext
            if ($previousChecksums.Hashes.Count -ne 5) { throw 'Latest published release checksum inventory is incomplete.' }
        }
    }
    finally {
        $resolvedTemp = [IO.Path]::GetFullPath($verificationRoot)
        if (-not $resolvedTemp.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Refusing to remove a path outside the system temp directory.' }
        Remove-Item -LiteralPath $resolvedTemp -Recurse -Force
    }
}
else {
    $baseline = [Environment]::GetEnvironmentVariable('OURHOME_ANDROID_SIGNER_SHA256')
    if (-not $baseline -or $baseline -notmatch '^[A-Fa-f0-9]{64}$') {
        throw 'For the first GitHub release, set OURHOME_ANDROID_SIGNER_SHA256 to the trusted release-certificate digest before publishing.'
    }
    if ($metadata.SignerSha256Digests.Count -ne 1 -or $baseline.ToLowerInvariant() -cne $metadata.SignerSha256) {
        throw 'APK signer does not match OURHOME_ANDROID_SIGNER_SHA256.'
    }
}

$remoteTagOutput = & git -C $context.Root ls-remote --tags origin "refs/tags/$($context.Tag)" "refs/tags/$($context.Tag)^{}" 2>&1
$remoteTagExit = $LASTEXITCODE
$remoteTagLines = @($remoteTagOutput | Where-Object { $_ -match '^[A-Fa-f0-9]{40,64}\s+refs/tags/' })
if ($remoteTagExit -notin @(0, 2)) { throw 'Unable to check whether the release tag already exists on origin.' }

$localTagObject = Get-OurHomeLocalTagObject -RepositoryRoot $context.Root -Tag $context.Tag
$localTagExists = $null -ne $localTagObject
if ($localTagExists) {
    $localTagCommit = (& git -C $context.Root rev-list -n 1 $context.Tag | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect local tag $($context.Tag)." }
    Assert-OurHomeLocalTagState -ObjectType $localTagObject -ResolvedCommit $localTagCommit -ExpectedCommit $head | Out-Null
}

if ($remoteTagLines.Count -gt 0) {
    $peeledLine = $remoteTagLines | Where-Object { $_ -match "refs/tags/$([regex]::Escape($context.Tag))\^\{\}$" } | Select-Object -First 1
    if (-not $peeledLine) { throw 'Existing remote release tag is not an annotated tag.' }
    $remoteTagCommit = ($peeledLine -split '\s+')[0]
    if ($remoteTagCommit -cne $head) { throw 'Existing remote release tag points to a different commit; tags are immutable.' }
    if (-not $localTagExists) {
        Invoke-OurHomeCommand -FilePath 'git' -ArgumentList @('-C', $context.Root, 'fetch', 'origin', "refs/tags/$($context.Tag):refs/tags/$($context.Tag)") -FailureMessage 'Unable to fetch the existing release tag'
        $localTagObject = Get-OurHomeLocalTagObject -RepositoryRoot $context.Root -Tag $context.Tag
        $localTagCommit = (& git -C $context.Root rev-list -n 1 $context.Tag | Out-String).Trim()
        if ($LASTEXITCODE -ne 0) { throw "Unable to inspect local tag $($context.Tag)." }
        Assert-OurHomeLocalTagState -ObjectType $localTagObject -ResolvedCommit $localTagCommit -ExpectedCommit $head | Out-Null
    }
}
elseif (-not $localTagExists) {
    Invoke-OurHomeCommand -FilePath 'git' -ArgumentList @('-C', $context.Root, 'tag', '-a', $context.Tag, '-m', $title) -FailureMessage 'Unable to create the annotated release tag'
}

if ($remoteTagLines.Count -eq 0) {
    Invoke-OurHomeCommand -FilePath 'git' -ArgumentList @('-C', $context.Root, 'push', 'origin', $context.Tag) -FailureMessage 'Unable to push the annotated release tag'
}

$release = $null
$releaseListOutput = & gh release list --limit 1000 --json tagName,isDraft 2>&1
$releaseListExit = $LASTEXITCODE
if ($releaseListExit -ne 0) { throw 'Unable to inspect existing GitHub releases.' }
$releaseEntries = @()
if (($releaseListOutput | Out-String).Trim()) { $releaseEntries = @(($releaseListOutput | Out-String) | ConvertFrom-Json) }
$listedRelease = Select-OurHomeReleaseListEntry -Entries $releaseEntries -Tag $context.Tag
$expectedAssetNames = @((Get-OurHomeReleasePayloadAssets -Context $context | ForEach-Object { $_.Name }) + 'SHA256SUMS.txt')
if ($listedRelease) {
    $releaseOutput = & gh release view $context.Tag --json isDraft,assets 2>&1
    $releaseViewExit = $LASTEXITCODE
    if ($releaseViewExit -ne 0) { throw 'GitHub release was listed but could not be inspected.' }
    $release = (($releaseOutput | Out-String) | ConvertFrom-Json)
    if (-not $release.isDraft) { throw 'Published GitHub releases are immutable; the existing release cannot be replaced.' }
    $unexpected = @($release.assets | Where-Object { $_.name -notin $expectedAssetNames })
    $duplicateAssets = @($release.assets | Group-Object name | Where-Object { $_.Count -ne 1 })
    if ($unexpected.Count -gt 0 -or $duplicateAssets.Count -gt 0) { throw 'The existing draft contains unexpected or duplicate assets; inspect it manually before resuming.' }
    $existingNames = @($release.assets | ForEach-Object { $_.name })
    if ($existingNames -contains 'SHA256SUMS.txt' -and $existingNames.Count -ne $expectedAssetNames.Count) {
        throw 'The draft contains a checksum inventory without the complete current asset set; inspect or recreate the draft before resuming.'
    }
}
else {
    $createArguments = @('release', 'create', $context.Tag, '--verify-tag', '--draft', '--title', $title, '--notes-file', $notes)
    Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList $createArguments -FailureMessage 'Unable to create the GitHub draft release'
    $releaseOutput = & gh release view $context.Tag --json isDraft,assets 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'Draft release was created but cannot be inspected; it remains unpublished.' }
    $release = (($releaseOutput | Out-String) | ConvertFrom-Json)
}

$expectedAssets = @((Get-OurHomeReleasePayloadAssets -Context $context | ForEach-Object { $_.Path }) + $context.ChecksumPath)
$existingNames = @($release.assets | ForEach-Object { $_.name })
foreach ($asset in $expectedAssets) {
    $assetName = Split-Path -Leaf $asset
    if ($existingNames -notcontains $assetName) {
        Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList @('release', 'upload', $context.Tag, $asset) -FailureMessage "Unable to upload $assetName; the GitHub release remains a draft"
    }
}

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$verificationRoot = Join-Path $tempRoot ("ourhome-release-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $verificationRoot | Out-Null
try {
    $downloadArguments = @('release', 'download', $context.Tag)
    foreach ($name in $expectedAssetNames) { $downloadArguments += @('--pattern', $name) }
    $downloadArguments += @('--dir', $verificationRoot)
    Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList $downloadArguments -FailureMessage 'Unable to download draft assets for verification'
    $remoteApk = Join-Path $verificationRoot 'ourhome-universal.apk'
    $remoteManifest = Join-Path $verificationRoot 'android-update.json'
    $remoteWindowsZip = Join-Path $verificationRoot 'OurHome-Windows-x64.zip'
    $remoteWindowsPackage = Join-Path $verificationRoot (Split-Path -Leaf $context.WindowsPackagePath)
    $remoteWindowsFeed = Join-Path $verificationRoot 'releases.win-x64.json'
    $remoteChecksums = Join-Path $verificationRoot 'SHA256SUMS.txt'
    $remoteContext = [pscustomobject]@{
        Version = $context.Version
        VersionCode = $context.VersionCode
        WindowsPackageId = $context.WindowsPackageId
        WindowsChannel = $context.WindowsChannel
        ApkPath = $remoteApk
        ManifestPath = $remoteManifest
        WindowsZipPath = $remoteWindowsZip
        WindowsPackagePath = $remoteWindowsPackage
        WindowsFeedPath = $remoteWindowsFeed
        ChecksumPath = $remoteChecksums
    }
    $remoteMetadata = Get-OurHomeApkMetadata -ApkPath $remoteApk -AndroidTools $tools
    if ($remoteMetadata.PackageName -ne 'com.ourhome.household' -or
        $remoteMetadata.VersionName -ne $context.Version -or
        $remoteMetadata.VersionCode -ne $context.VersionCode) {
        throw 'Downloaded draft APK has invalid OurHome package/version metadata.'
    }
    Assert-OurHomeUpdateManifest -ManifestPath $remoteManifest -ApkPath $remoteApk -Context $context -AndroidTools $tools | Out-Null
    Assert-OurHomeVelopackAssets -Context $remoteContext
    $remoteHashes = Assert-OurHomeSha256File -ChecksumPath $remoteChecksums -Context $remoteContext
    $remoteChecksumHash = (Get-FileHash -LiteralPath $remoteChecksums -Algorithm SHA256).Hash.ToLowerInvariant()
    $localChecksumHash = (Get-FileHash -LiteralPath $context.ChecksumPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $differentAssets = @($checksums.Hashes.Keys | Where-Object { $remoteHashes.Hashes[$_] -cne $checksums.Hashes[$_] })
    if ($differentAssets.Count -gt 0 -or $remoteChecksumHash -cne $localChecksumHash -or
        ($remoteMetadata.SignerSha256Digests -join ',') -cne ($metadata.SignerSha256Digests -join ',')) {
        throw "Downloaded draft assets do not match the locally validated release ($($differentAssets -join ', ')); the draft remains unpublished."
    }
}
finally {
    $resolvedTemp = [IO.Path]::GetFullPath($verificationRoot)
    if (-not $resolvedTemp.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Refusing to remove a path outside the system temp directory.' }
    Remove-Item -LiteralPath $resolvedTemp -Recurse -Force
}

$editArguments = @('release', 'edit', $context.Tag, '--draft=false', '--latest', '--title', $title)
$editArguments += @('--notes-file', $notes)
Invoke-OurHomeCommand -FilePath 'gh' -ArgumentList $editArguments -FailureMessage 'Unable to publish the verified GitHub release'
$publishedOutput = & gh release view $context.Tag --json url,isDraft,assets 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Release publication was attempted but could not be verified.' }
$published = (($publishedOutput | Out-String) | ConvertFrom-Json)
$publishedNames = @($published.assets | ForEach-Object { $_.name })
if ($published.isDraft -or $publishedNames.Count -ne $expectedAssetNames.Count -or
    @($publishedNames | Where-Object { $_ -notin $expectedAssetNames }).Count -gt 0 -or
    @($expectedAssetNames | Where-Object { $_ -notin $publishedNames }).Count -gt 0) {
    throw 'Published release verification failed.'
}
Write-Output $published.url
