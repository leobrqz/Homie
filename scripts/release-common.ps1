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
        ChecksumPath = Join-Path $root 'dist\SHA256SUMS.txt'
    }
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

function Assert-OurHomeReleaseSigningEnvironment {
    $required = @(
        'OURHOME_ANDROID_KEYSTORE',
        'OURHOME_ANDROID_STORE_PASSWORD',
        'OURHOME_ANDROID_KEY_ALIAS',
        'OURHOME_ANDROID_KEY_PASSWORD'
    )
    $missing = @($required | Where-Object { [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_)) })
    if ($missing.Count -gt 0) {
        throw "Release signing is not configured. Set all OURHOME_ANDROID_* signing variables externally: $($missing -join ', '). Values are never stored in the repository."
    }

    $storePath = [Environment]::GetEnvironmentVariable('OURHOME_ANDROID_KEYSTORE')
    if (-not [IO.Path]::IsPathRooted($storePath) -or -not (Test-Path -LiteralPath $storePath -PathType Leaf)) {
        throw 'OURHOME_ANDROID_KEYSTORE must point to an existing keystore using an absolute path.'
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
    $badgingText = $badging -join "`n"
    $match = [regex]::Match($badgingText, "(?m)^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'")
    if (-not $match.Success) { throw 'APK package/version metadata is missing or invalid.' }

    $signature = & $AndroidTools.ApkSigner verify --print-certs $ApkPath 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
    $signatureText = $signature -join "`n"
    $digestMatch = [regex]::Match($signatureText, '(?i)certificate SHA-256 digest:\s*([a-f0-9:]{64,95})')
    if (-not $digestMatch.Success) { throw 'APK signer SHA-256 certificate digest is missing.' }
    $digest = ($digestMatch.Groups[1].Value -replace ':', '').ToLowerInvariant()
    if ($digest.Length -ne 64) { throw 'APK signer SHA-256 certificate digest has an invalid length.' }
    if ($signatureText -match '(?i)CN=Android Debug') { throw 'A debug-signed APK cannot be published as a release.' }

    return [pscustomobject]@{
        PackageName = $match.Groups[1].Value
        VersionCode = [int]$match.Groups[2].Value
        VersionName = $match.Groups[3].Value
        SignerSha256 = $digest
    }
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
    if ($metadata.VersionName -ne $Context.Version -or $metadata.VersionCode -ne $Context.VersionCode) {
        throw "APK version mismatch. Expected $($Context.Version) (versionCode $($Context.VersionCode)); found $($metadata.VersionName) (versionCode $($metadata.VersionCode))."
    }
    return $metadata
}

function Write-OurHomeReleaseChecksums {
    param([Parameter(Mandatory = $true)]$Context)

    $hash = (Get-FileHash -LiteralPath $Context.ApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath $Context.ChecksumPath -Value "$hash  ourhome-universal.apk" -Encoding ascii
}

function Assert-OurHomeSha256File {
    param(
        [Parameter(Mandatory = $true)][string]$ChecksumPath,
        [Parameter(Mandatory = $true)][string]$ApkPath
    )

    $lines = @(Get-Content -LiteralPath $ChecksumPath)
    if ($lines.Count -ne 1 -or $lines[0] -notmatch '^([A-Fa-f0-9]{64})  ourhome-universal\.apk$') {
        throw 'SHA256SUMS.txt must contain exactly one checksum for ourhome-universal.apk.'
    }
    $expected = $Matches[1].ToLowerInvariant()
    $actual = (Get-FileHash -LiteralPath $ApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -cne $expected) { throw 'APK checksum does not match SHA256SUMS.txt.' }
    return $actual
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
