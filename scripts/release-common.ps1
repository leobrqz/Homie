$ErrorActionPreference = 'Stop'

function ConvertFrom-OurHomeSemVer {
    param([Parameter(Mandatory = $true)][string]$Version)

    $match = [regex]::Match($Version, '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$')
    if (-not $match.Success) { throw "Version '$Version' must use stable SemVer MAJOR.MINOR.PATCH without leading zeroes." }

    $major = [int64]$match.Groups[1].Value
    $minor = [int64]$match.Groups[2].Value
    $patch = [int64]$match.Groups[3].Value
    if ($major -gt 2099 -or $minor -gt 999 -or $patch -gt 999) {
        throw "Version '$Version' exceeds the supported Android versionCode range."
    }

    return [pscustomobject]@{
        Version = $Version
        Major = $major
        Minor = $minor
        Patch = $patch
        VersionCode = [int](($major * 1000000) + ($minor * 1000) + $patch + 1)
    }
}

function Compare-OurHomeSemVer {
    param(
        [Parameter(Mandatory = $true)][string]$Left,
        [Parameter(Mandatory = $true)][string]$Right
    )

    $leftVersion = ConvertFrom-OurHomeSemVer $Left
    $rightVersion = ConvertFrom-OurHomeSemVer $Right
    foreach ($field in @('Major', 'Minor', 'Patch')) {
        if ($leftVersion.$field -gt $rightVersion.$field) { return 1 }
        if ($leftVersion.$field -lt $rightVersion.$field) { return -1 }
    }
    return 0
}

function Assert-OurHomeReleaseVersionIsNewer {
    param(
        [Parameter(Mandatory = $true)][string]$CandidateVersion,
        [Parameter(Mandatory = $true)][int]$CandidateVersionCode,
        [Parameter(Mandatory = $true)][string]$PreviousVersion,
        [Parameter(Mandatory = $true)][int]$PreviousVersionCode
    )

    $candidate = ConvertFrom-OurHomeSemVer $CandidateVersion
    $previous = ConvertFrom-OurHomeSemVer $PreviousVersion
    $comparison = Compare-OurHomeSemVer $CandidateVersion $PreviousVersion
    if ($comparison -lt 0) { throw "Release $CandidateVersion is older than the latest published version $PreviousVersion." }
    if ($comparison -eq 0) { throw "Release $CandidateVersion is already published; only an exact matching draft may be resumed." }
    if ($CandidateVersionCode -ne $candidate.VersionCode) {
        throw "Candidate APK versionCode $CandidateVersionCode does not match $CandidateVersion (expected $($candidate.VersionCode))."
    }
    if ($PreviousVersionCode -ne $previous.VersionCode) {
        throw "Latest published APK versionCode $PreviousVersionCode does not match tag $PreviousVersion (expected $($previous.VersionCode))."
    }
    if ($CandidateVersionCode -le $PreviousVersionCode) {
        throw "Candidate Android versionCode $CandidateVersionCode must be greater than the latest published versionCode $PreviousVersionCode."
    }
}

function Get-OurHomeLocalTagObject {
    param(
        [Parameter(Mandatory = $true)][string]$RepositoryRoot,
        [Parameter(Mandatory = $true)][string]$Tag
    )

    # `git tag --list` exits successfully for an absent tag, so discovery does
    # not turn the expected miss into a NativeCommandError under strict mode.
    $names = @(& git -C $RepositoryRoot tag --list --format='%(refname:short)' -- $Tag)
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect local tag $Tag." }
    if (@($names | Where-Object { $_ -ceq $Tag }).Count -eq 0) { return $null }
    $object = (& git -C $RepositoryRoot cat-file -t $Tag | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect local tag $Tag." }
    return $object
}

function Assert-OurHomeLocalTagState {
    param(
        [Parameter(Mandatory = $true)][string]$ObjectType,
        [Parameter(Mandatory = $true)][string]$ResolvedCommit,
        [Parameter(Mandatory = $true)][string]$ExpectedCommit
    )

    if ($ObjectType -ne 'tag' -or $ResolvedCommit -cne $ExpectedCommit) {
        throw 'Existing local release tag is not an annotated tag for the pushed release commit.'
    }
    return $true
}

function Select-OurHomeReleaseListEntry {
    param(
        [Parameter(Mandatory = $true)]$Entries,
        [Parameter(Mandatory = $true)][string]$Tag
    )

    return @($Entries | Where-Object { [string]$_.tagName -ceq $Tag } | Select-Object -First 1)
}

function Get-OurHomeReleaseContext {
    $root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
    $packagePath = Join-Path $root 'package.json'
    $package = Get-Content -Raw -LiteralPath $packagePath | ConvertFrom-Json
    $version = ConvertFrom-OurHomeSemVer ([string]$package.version)
    return [pscustomobject]@{
        Root = $root
        Version = $version.Version
        VersionCode = $version.VersionCode
        Tag = "v$($version.Version)"
        ApkPath = Join-Path $root 'dist\ourhome-universal.apk'
        ManifestPath = Join-Path $root 'dist\android-update.json'
        ChecksumPath = Join-Path $root 'dist\SHA256SUMS.txt'
    }
}

function Assert-OurHomeReleaseSourceState {
    param([Parameter(Mandatory = $true)]$Context)

    $branch = (& git -C $Context.Root branch --show-current 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $branch -ne 'main') { throw 'Release builds must use main.' }
    $changes = @(& git -C $Context.Root status --porcelain 2>&1)
    if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect the Git working tree.' }
    if ($changes.Count -gt 0) { throw 'Release builds require a clean working tree.' }

    Invoke-OurHomeCommand -FilePath 'git' -ArgumentList @('-C', $Context.Root, 'fetch', 'origin', 'main') -FailureMessage 'Unable to refresh origin/main'
    $head = (& git -C $Context.Root rev-parse HEAD 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Unable to resolve HEAD.' }
    $originMain = (& git -C $Context.Root rev-parse origin/main 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $head -cne $originMain) { throw 'Release commit must already be pushed to origin/main.' }
    return $head
}

function Get-OurHomeWorktreeComparisonPath {
    param([Parameter(Mandatory = $true)][string]$Path)

    $platformPath = $Path.Replace('/', [IO.Path]::DirectorySeparatorChar)
    $fullPath = [IO.Path]::GetFullPath($platformPath)
    return $fullPath.Replace('\', '/').ToLowerInvariant()
}

function Get-OurHomeAndroidTools {
    $sdkRoots = @(
        $env:ANDROID_HOME,
        $env:ANDROID_SDK_ROOT,
        $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Android\Sdk' })
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique

    foreach ($sdkRoot in $sdkRoots) {
        $buildToolsRoot = Join-Path $sdkRoot 'build-tools'
        if (-not (Test-Path -LiteralPath $buildToolsRoot)) { continue }
        $versions = Get-ChildItem -LiteralPath $buildToolsRoot -Directory |
            Where-Object { $_.Name -match '^\d+(\.\d+){0,2}$' } |
            Sort-Object { [version]$_.Name } -Descending
        foreach ($version in $versions) {
            $aapt = Join-Path $version.FullName 'aapt.exe'
            $signer = Join-Path $version.FullName 'apksigner.bat'
            if ((Test-Path -LiteralPath $aapt) -and (Test-Path -LiteralPath $signer)) {
                return [pscustomobject]@{ Aapt = $aapt; ApkSigner = $signer; SdkRoot = $sdkRoot }
            }
        }
    }

    throw 'Android SDK build-tools (aapt.exe and apksigner.bat) were not found. Set ANDROID_HOME or ANDROID_SDK_ROOT.'
}

function ConvertFrom-OurHomeApkInspection {
    param(
        [Parameter(Mandatory = $true)][string]$BadgingText,
        [Parameter(Mandatory = $true)][string]$SignatureText
    )

    $match = [regex]::Match($badgingText, "(?m)^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'")
    if (-not $match.Success) { throw 'APK package/version metadata is missing or invalid.' }
    $minSdkMatch = [regex]::Match($badgingText, "(?m)^sdkVersion:'(\d+)'$")
    $targetSdkMatch = [regex]::Match($badgingText, "(?m)^targetSdkVersion:'(\d+)'$")
    $maxSdkMatch = [regex]::Match($badgingText, "(?m)^maxSdkVersion:'(\d+)'$")
    if (-not $minSdkMatch.Success -or -not $targetSdkMatch.Success) { throw 'APK minSdk/targetSdk metadata is missing.' }
    $nativeCodeLine = [regex]::Match($badgingText, '(?m)^native-code:(.*)$')
    $abis = @()
    if ($nativeCodeLine.Success) {
        $abis = @([regex]::Matches($nativeCodeLine.Groups[1].Value, "'([^']+)'" ) | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
    }

    $digestMatches = [regex]::Matches($signatureText, '(?im)^(?:Signer #\d+|V[23] Signer(?: #\d+)?):?\s+certificate SHA-256 digest:\s*([a-f0-9:]{64,95})\s*$')
    if ($digestMatches.Count -eq 0) { throw 'APK signer SHA-256 certificate digest is missing.' }
    $digests = @($digestMatches | ForEach-Object { ($_.Groups[1].Value -replace ':', '').ToLowerInvariant() } | Sort-Object -Unique)
    if (@($digests | Where-Object { $_.Length -ne 64 }).Count -gt 0) { throw 'APK signer SHA-256 certificate digest has an invalid length.' }
    return [pscustomobject]@{
        PackageName = $match.Groups[1].Value
        VersionCode = [int]$match.Groups[2].Value
        VersionName = $match.Groups[3].Value
        MinSdk = [int]$minSdkMatch.Groups[1].Value
        TargetSdk = [int]$targetSdkMatch.Groups[1].Value
        MaxSdk = if ($maxSdkMatch.Success) { [int]$maxSdkMatch.Groups[1].Value } else { $null }
        Abis = $abis
        SignerSha256 = $digests[0]
        SignerSha256Digests = $digests
    }
}

function Get-OurHomeApkMetadata {
    param(
        [Parameter(Mandatory = $true)][string]$ApkPath,
        [Parameter(Mandatory = $true)]$AndroidTools
    )

    if (-not (Test-Path -LiteralPath $ApkPath -PathType Leaf)) {
        throw "APK not found: $ApkPath. Run scripts/build-release.ps1 first."
    }

    $badging = & $AndroidTools.Aapt dump badging $ApkPath 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'aapt could not read the APK metadata.' }
    $signature = & $AndroidTools.ApkSigner verify --print-certs $ApkPath 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
    return ConvertFrom-OurHomeApkInspection -BadgingText ($badging -join "`n") -SignatureText ($signature -join "`n")
}

function Assert-OurHomeReleaseApk {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$AndroidTools
    )

    $gradleFile = Join-Path $Context.Root 'android\app\build.gradle'
    $gradle = [IO.File]::ReadAllText($gradleFile)
    if ($gradle -notmatch '(?s)splits\s*\{\s*abi\s*\{\s*enable\s+false\s*\}\s*\}') {
        throw 'Android ABI splits must remain disabled for the release APK to be universal.'
    }

    $metadata = Get-OurHomeApkMetadata -ApkPath $Context.ApkPath -AndroidTools $AndroidTools
    if ($metadata.PackageName -ne 'com.ourhome.household') { throw 'APK application ID does not match OurHome.' }
    if ($null -ne $metadata.MaxSdk) { throw 'APK declares maxSdk, but the current updater contract requires maxSdk:null.' }
    if ($metadata.VersionName -ne $Context.Version -or $metadata.VersionCode -ne $Context.VersionCode) {
        throw "APK version mismatch. Expected $($Context.Version) (versionCode $($Context.VersionCode)); found $($metadata.VersionName) (versionCode $($metadata.VersionCode))."
    }
    return $metadata
}

function Write-OurHomeReleaseChecksums {
    param([Parameter(Mandatory = $true)]$Context)

    $apkHash = (Get-FileHash -LiteralPath $Context.ApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $manifestHash = (Get-FileHash -LiteralPath $Context.ManifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath $Context.ChecksumPath -Value @(
        "$apkHash  ourhome-universal.apk",
        "$manifestHash  android-update.json"
    ) -Encoding ascii
}

function Assert-OurHomeSha256File {
    param(
        [Parameter(Mandatory = $true)][string]$ChecksumPath,
        [Parameter(Mandatory = $true)][string]$ApkPath,
        [Parameter(Mandatory = $true)][string]$ManifestPath
    )

    $lines = @(Get-Content -LiteralPath $ChecksumPath)
    if ($lines.Count -ne 2) { throw 'SHA256SUMS.txt must contain exactly the APK and update catalog checksums.' }
    $apkLine = @($lines | Where-Object { $_ -match '^([A-Fa-f0-9]{64})  ourhome-universal\.apk$' })
    if ($apkLine.Count -ne 1) { throw 'SHA256SUMS.txt must contain one checksum for ourhome-universal.apk.' }
    $apkExpected = [regex]::Match($apkLine[0], '^([A-Fa-f0-9]{64})  ').Groups[1].Value.ToLowerInvariant()
    $manifestLine = @($lines | Where-Object { $_ -match '^([A-Fa-f0-9]{64})  android-update\.json$' })
    if ($manifestLine.Count -ne 1) { throw 'SHA256SUMS.txt must contain one checksum for android-update.json.' }
    $manifestExpected = [regex]::Match($manifestLine[0], '^([A-Fa-f0-9]{64})  ').Groups[1].Value.ToLowerInvariant()

    $apkActual = (Get-FileHash -LiteralPath $ApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($apkActual -cne $apkExpected) { throw 'APK checksum does not match SHA256SUMS.txt.' }
    $manifestActual = (Get-FileHash -LiteralPath $ManifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($manifestActual -cne $manifestExpected) { throw 'Update catalog checksum does not match SHA256SUMS.txt.' }
    return [pscustomobject]@{
        ApkSha256 = $apkActual
        ManifestSha256 = $manifestActual
    }
}

function New-OurHomeUpdateManifestData {
    param(
        [Parameter(Mandatory = $true)]$Metadata,
        [Parameter(Mandatory = $true)][string]$ApkPath
    )

    if ($null -ne $Metadata.MaxSdk) { throw 'APK declares maxSdk, but the current updater contract requires maxSdk:null.' }
    $manifest = [ordered]@{
        schemaVersion = 1
        packageName = $Metadata.PackageName
        versionName = $Metadata.VersionName
        versionCode = $Metadata.VersionCode
        minSdk = $Metadata.MinSdk
        targetSdk = $Metadata.TargetSdk
        maxSdk = $Metadata.MaxSdk
        abis = @($Metadata.Abis)
        signerSha256 = @($Metadata.SignerSha256Digests)
        asset = [ordered]@{
            name = 'ourhome-universal.apk'
            size = [int64](Get-Item -LiteralPath $ApkPath).Length
            sha256 = (Get-FileHash -LiteralPath $ApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }
    return $manifest
}

function Assert-OurHomeUpdateManifestData {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)]$Metadata,
        [Parameter(Mandatory = $true)][string]$ApkPath,
        [Parameter(Mandatory = $true)]$Context,
        [switch]$AllowAnyVersion
    )

    if ($null -ne $Metadata.MaxSdk -or $null -ne $Manifest.maxSdk) {
        throw 'The current updater contract requires maxSdk:null in both APK metadata and update catalog.'
    }
    $apkHash = (Get-FileHash -LiteralPath $ApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $apkSize = [int64](Get-Item -LiteralPath $ApkPath).Length
    $expectedSigners = @($Metadata.SignerSha256Digests | Sort-Object -Unique)
    $expectedAbis = @($Metadata.Abis | Sort-Object -Unique)
    $manifestSignerValues = @($Manifest.signerSha256 | ForEach-Object { [string]$_ })
    $manifestAbiValues = @($Manifest.abis | ForEach-Object { [string]$_ })
    if ($manifestSignerValues.Count -ne $expectedSigners.Count -or
        @($manifestSignerValues | Where-Object { $_ -cnotmatch '^[a-f0-9]{64}$' }).Count -gt 0 -or
        @($manifestSignerValues | Sort-Object -Unique).Count -ne $manifestSignerValues.Count) {
        throw 'Update catalog signer fingerprints must be unique lowercase SHA-256 hex values.'
    }
    if (@($manifestAbiValues | Sort-Object -Unique).Count -ne $manifestAbiValues.Count) {
        throw 'Update catalog ABI entries must be unique.'
    }
    $manifestSigners = @($manifestSignerValues | Sort-Object -Unique)
    $manifestAbis = @($manifestAbiValues | Sort-Object -Unique)

    if ($Manifest.schemaVersion -ne 1 -or $Manifest.packageName -ne $Metadata.PackageName -or
        $Manifest.versionName -ne $Metadata.VersionName -or $Manifest.versionCode -ne $Metadata.VersionCode -or
        $Manifest.minSdk -ne $Metadata.MinSdk -or $Manifest.targetSdk -ne $Metadata.TargetSdk -or
        $Manifest.maxSdk -ne $Metadata.MaxSdk -or $Manifest.asset.name -ne 'ourhome-universal.apk' -or
        $Manifest.asset.size -ne $apkSize -or $Manifest.asset.sha256 -cne $apkHash) {
        throw 'Update catalog metadata does not match the APK.'
    }
    if (($manifestSigners -join ',') -cne ($expectedSigners -join ',') -or
        ($manifestAbis -join ',') -cne ($expectedAbis -join ',')) {
        throw 'Update catalog signer or ABI list does not match the APK.'
    }
    if ($Metadata.PackageName -ne 'com.ourhome.household' -or (-not $AllowAnyVersion -and
        ($Metadata.VersionName -ne $Context.Version -or $Metadata.VersionCode -ne $Context.VersionCode))) {
        throw 'Update catalog APK does not match the current OurHome release version.'
    }
    return $Manifest
}

function New-OurHomeUpdateManifest {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$AndroidTools
    )

    $metadata = Assert-OurHomeReleaseApk -Context $Context -AndroidTools $AndroidTools
    $manifest = New-OurHomeUpdateManifestData -Metadata $metadata -ApkPath $Context.ApkPath
    $json = $manifest | ConvertTo-Json -Depth 10
    [IO.File]::WriteAllText($Context.ManifestPath, $json, [Text.UTF8Encoding]::new($false))
    return $manifest
}

function Assert-OurHomeUpdateManifest {
    param(
        [Parameter(Mandatory = $true)][string]$ManifestPath,
        [Parameter(Mandatory = $true)][string]$ApkPath,
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$AndroidTools,
        [switch]$AllowAnyVersion
    )

    $metadata = Get-OurHomeApkMetadata -ApkPath $ApkPath -AndroidTools $AndroidTools
    $manifest = Get-Content -Raw -LiteralPath $ManifestPath | ConvertFrom-Json
    return Assert-OurHomeUpdateManifestData -Manifest $manifest -Metadata $metadata -ApkPath $ApkPath -Context $Context -AllowAnyVersion:$AllowAnyVersion
}

function Invoke-OurHomeCommand {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string[]]$ArgumentList,
        [Parameter(Mandatory = $true)][string]$FailureMessage
    )

    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) { throw "$FailureMessage (exit code $LASTEXITCODE)." }
}

function Assert-OurHomeNotesOutsideRepository {
    param(
        [Parameter(Mandatory = $true)][string]$NotesFile,
        [Parameter(Mandatory = $true)][string]$RepositoryRoot
    )

    $notes = (Resolve-Path -LiteralPath $NotesFile).Path
    $rootPrefix = [IO.Path]::GetFullPath($RepositoryRoot).TrimEnd('\') + '\'
    if ($notes.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Release notes must be kept outside the repository; repository Markdown documents describe current state only.'
    }
    if ([string]::IsNullOrWhiteSpace([IO.File]::ReadAllText($notes))) { throw 'Release notes cannot be empty.' }
    return $notes
}
