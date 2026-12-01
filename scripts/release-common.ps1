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
        WindowsPackageId = 'ourhome'
        WindowsChannel = 'win-x64'
        WindowsZipPath = Join-Path $root 'dist\OurHome-Windows-x64.zip'
        WindowsPackagePath = Join-Path $root "dist\ourhome-$($version.Version)-win-x64-full.nupkg"
        WindowsFeedPath = Join-Path $root 'dist\releases.win-x64.json'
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

function Get-OurHomeWindowsBuildTools {
    $nodeCommand = Get-Command 'node' -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { throw 'Windows release prerequisite missing: Node.js x64 was not found on PATH.' }
    $nodeArchitecture = @(& $nodeCommand.Source -p 'process.arch' 2>&1)
    if ($LASTEXITCODE -ne 0 -or $nodeArchitecture.Count -ne 1 -or $nodeArchitecture[0].Trim() -cne 'x64') {
        throw 'Windows release prerequisite invalid: Node.js must be the x64 build.'
    }

    $dotnetCommand = Get-Command 'dotnet' -ErrorAction SilentlyContinue
    if (-not $dotnetCommand) { throw 'Windows release prerequisite missing: .NET SDK 8 was not found on PATH.' }
    $sdkList = @(& $dotnetCommand.Source --list-sdks 2>&1)
    if ($LASTEXITCODE -ne 0) { throw 'Windows release prerequisite check failed: dotnet --list-sdks returned an error.' }
    $sdk8 = @($sdkList | Where-Object { $_ -match '^8\.' })
    if ($sdk8.Count -eq 0) { throw 'Windows release prerequisite missing: .NET SDK 8 is required for Velopack packaging.' }

    $windows = if ($env:WINDIR) { $env:WINDIR } else { 'C:\Windows' }
    $framework = Join-Path $windows 'Microsoft.NET\Framework64\v4.0.30319'
    $compiler = Join-Path $framework 'csc.exe'
    if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
        throw 'Windows release prerequisite missing: x64 .NET Framework 4 compiler is required to build the native tray launcher.'
    }
    foreach ($reference in @('System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll')) {
        if (-not (Test-Path -LiteralPath (Join-Path $framework $reference) -PathType Leaf)) {
            throw "Windows release prerequisite missing: in-box .NET Framework reference $reference."
        }
    }

    return [pscustomobject]@{
        Node = $nodeCommand.Source
        NodeArchitecture = 'x64'
        Dotnet = $dotnetCommand.Source
        DotnetSdk8 = [string]$sdk8[0]
        FrameworkCompiler = $compiler
    }
}

function ConvertFrom-OurHomeApkInspection {
    param(
        [Parameter(Mandatory = $true)][string]$BadgingText,
        [Parameter(Mandatory = $true)][string]$SignatureText
    )

    $badgingText = $BadgingText.Replace("`r`n", "`n").Replace("`r", "`n")
    $signatureText = $SignatureText.Replace("`r`n", "`n").Replace("`r", "`n")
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

    $assets = @(Get-OurHomeReleasePayloadAssets -Context $Context)
    $lines = foreach ($asset in $assets) {
        if (-not (Test-Path -LiteralPath $asset.Path -PathType Leaf)) {
            throw "Release asset is missing: $($asset.Name)."
        }
        $hash = (Get-FileHash -LiteralPath $asset.Path -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $($asset.Name)"
    }
    Set-Content -LiteralPath $Context.ChecksumPath -Value $lines -Encoding ascii
}

function Get-OurHomeReleasePayloadAssets {
    param([Parameter(Mandatory = $true)]$Context)

    return @(
        [pscustomobject]@{ Name = 'ourhome-universal.apk'; Path = $Context.ApkPath },
        [pscustomobject]@{ Name = 'android-update.json'; Path = $Context.ManifestPath },
        [pscustomobject]@{ Name = 'OurHome-Windows-x64.zip'; Path = $Context.WindowsZipPath },
        [pscustomobject]@{ Name = (Split-Path -Leaf $Context.WindowsPackagePath); Path = $Context.WindowsPackagePath },
        [pscustomobject]@{ Name = 'releases.win-x64.json'; Path = $Context.WindowsFeedPath }
    )
}

function Get-OurHomePeMachine {
    param([Parameter(Mandatory = $true)][string]$Path)

    $stream = [IO.File]::OpenRead($Path)
    try {
        return Get-OurHomePeMachineFromStream -Stream $stream -Length $stream.Length
    }
    finally {
        $stream.Dispose()
    }
}

function Get-OurHomePeMachineFromStream {
    param(
        [Parameter(Mandatory = $true)][IO.Stream]$Stream,
        [Parameter(Mandatory = $true)][long]$Length
    )

    if ($Length -lt 70) { throw 'Windows executable has an invalid MZ header.' }
    $dosHeader = New-Object byte[] 64
    $readBytes = 0
    while ($readBytes -lt $dosHeader.Length) {
        $read = $Stream.Read($dosHeader, $readBytes, $dosHeader.Length - $readBytes)
        if ($read -le 0) { throw 'Windows executable has a truncated MZ header.' }
        $readBytes += $read
    }
    if ($dosHeader[0] -ne 0x4D -or $dosHeader[1] -ne 0x5A) { throw 'Windows executable has an invalid MZ header.' }
    $peOffset = [BitConverter]::ToInt32($dosHeader, 0x3C)
    if ($peOffset -lt 64 -or $peOffset -gt ($Length - 6)) { throw 'Windows executable has an invalid PE offset.' }
    if ($Stream.CanSeek) {
        $Stream.Position = $peOffset
    }
    else {
        $remaining = $peOffset - $dosHeader.Length
        $skipBuffer = New-Object byte[] 8192
        while ($remaining -gt 0) {
            $read = $Stream.Read($skipBuffer, 0, [Math]::Min($skipBuffer.Length, $remaining))
            if ($read -le 0) { throw 'Windows executable has a truncated PE header.' }
            $remaining -= $read
        }
    }
    $peHeader = New-Object byte[] 6
    $readBytes = 0
    while ($readBytes -lt $peHeader.Length) {
        $read = $Stream.Read($peHeader, $readBytes, $peHeader.Length - $readBytes)
        if ($read -le 0) { throw 'Windows executable has a truncated PE header.' }
        $readBytes += $read
    }
    if ($peHeader[0] -ne 0x50 -or $peHeader[1] -ne 0x45 -or $peHeader[2] -ne 0 -or $peHeader[3] -ne 0) {
        throw 'Windows executable has no PE signature.'
    }
    return [BitConverter]::ToUInt16($peHeader, 4)
}

function Assert-OurHomeWindowsPayload {
    param([Parameter(Mandatory = $true)][string]$PayloadDirectory)

    $resolvedPayload = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $PayloadDirectory).Path)
    $exePath = Join-Path $resolvedPayload 'OurHome.exe'
    if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) { throw 'Windows payload must contain OurHome.exe at its root.' }
    if ((Get-OurHomePeMachine -Path $exePath) -ne 0x8664) { throw 'Windows OurHome.exe must target x64 (AMD64).' }
    $requiredFiles = @(
        'resources\runtime\node.exe',
        'Velopack.dll',
        'Newtonsoft.Json.dll',
        'resources\app\package.json',
        'resources\app\dist\public\index.html',
        'resources\app\dist\server\main.js',
        'resources\app\dist\shared\pantry.js',
        'resources\app\node_modules\fastify\package.json',
        'resources\app\node_modules\better-sqlite3\package.json',
        'resources\app\node_modules\better-sqlite3\build\Release\better_sqlite3.node',
        'resources\app\node_modules\velopack\lib\native\velopack_nodeffi_win_x64_msvc.node'
    )
    foreach ($relativePath in $requiredFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $resolvedPayload $relativePath) -PathType Leaf)) {
            throw "Pruned Windows payload is missing required runtime file $relativePath."
        }
    }
    if (@(Get-ChildItem -LiteralPath (Join-Path $resolvedPayload 'resources\app\dist\server\migrations') -File -Filter '*.sql').Count -eq 0) {
        throw 'Pruned Windows payload must include SQL migrations.'
    }
    $forbidden = @(
        'resources\app\node_modules\electron',
        'resources\app\node_modules\electron-builder',
        'resources\app\node_modules\react',
        'resources\app\node_modules\react-dom',
        'resources\app\node_modules\@capacitor',
        'resources\app\node_modules\@fontsource-variable'
    )
    foreach ($relativePath in $forbidden) {
        if (Test-Path -LiteralPath (Join-Path $resolvedPayload $relativePath)) {
            throw "Windows runtime payload includes a development or browser dependency: $relativePath."
        }
    }
    return $exePath
}

function Assert-OurHomeWindowsPortableZip {
    param([Parameter(Mandatory = $true)][string]$ZipPath)

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') })
        $zipBytes = (Get-Item -LiteralPath $ZipPath).Length
        if ($zipBytes -gt 60MB) { throw "Windows portable ZIP exceeds the 60 MiB limit ($zipBytes bytes)." }
        if (@($names | Where-Object { $_ -ieq 'OurHome.exe' }).Count -ne 1 -or
            @($names | Where-Object { $_ -ieq 'Update.exe' }).Count -ne 1 -or
            @($names | Where-Object { $_ -ceq '.portable' }).Count -ne 1 -or
            @($names | Where-Object { $_ -match '^current/.+' }).Count -eq 0 -or
            @($names | Where-Object { $_ -match '^current/OurHome\.exe$' -or $_ -match '^current/ourhome\.exe$' }).Count -ne 1) {
            throw 'Velopack portable ZIP must contain its marker, root launcher, Update.exe, and current/OurHome.exe.'
        }
        $requiredEntries = @(
            'current/Velopack.dll',
            'current/Newtonsoft.Json.dll',
            'current/resources/runtime/node.exe',
            'current/resources/app/package.json',
            'current/resources/app/dist/public/index.html',
            'current/resources/app/dist/server/main.js',
            'current/resources/app/dist/shared/pantry.js',
            'current/resources/app/node_modules/fastify/package.json',
            'current/resources/app/node_modules/better-sqlite3/package.json',
            'current/resources/app/node_modules/better-sqlite3/build/Release/better_sqlite3.node',
            'current/resources/app/node_modules/velopack/lib/native/velopack_nodeffi_win_x64_msvc.node'
        )
        foreach ($requiredEntry in $requiredEntries) {
            if (@($names | Where-Object { $_ -ceq $requiredEntry }).Count -ne 1) {
                throw "Velopack portable ZIP is missing required runtime entry $requiredEntry."
            }
        }
        if (@($names | Where-Object { $_ -match '^current/resources/app/dist/server/migrations/[^/]+\.sql$' }).Count -eq 0) {
            throw 'Velopack portable ZIP must contain SQL migrations.'
        }
        if (@($names | Where-Object { $_ -match '(?i)(^|/)(electron\.exe|chrome_.*\.pak|locales/[^/]+\.pak|node_modules/(electron|electron-builder|react|react-dom)(/|$)|node_modules/@capacitor/)' }).Count -gt 0) {
            throw 'Velopack portable ZIP contains Electron/Chromium or a development-only browser dependency.'
        }
        $badNames = @($names | Where-Object {
            $_.StartsWith('/') -or $_ -match '^[A-Za-z]:' -or
            @($_.Split('/') | Where-Object { $_ -eq '..' -or $_ -eq '.' }).Count -gt 0
        })
        if ($badNames.Count -gt 0) { throw 'Velopack portable ZIP contains an unsafe entry path.' }
        if (@($names | Sort-Object -Unique).Count -ne $names.Count) { throw 'Velopack portable ZIP contains duplicate entry paths.' }

        foreach ($entryName in @('OurHome.exe', 'current/OurHome.exe')) {
            $exeEntry = $archive.Entries | Where-Object { $_.FullName -ieq $entryName } | Select-Object -First 1
            $exeStream = $exeEntry.Open()
            try {
                if ((Get-OurHomePeMachineFromStream -Stream $exeStream -Length $exeEntry.Length) -ne 0x8664) {
                    throw "Portable ZIP $entryName must target x64 (AMD64)."
                }
            }
            finally { $exeStream.Dispose() }
        }

    }
    finally {
        $archive.Dispose()
    }
}

function Assert-OurHomeHistoricalWindowsZip {
    param([Parameter(Mandatory = $true)][string]$ZipPath)

    if ((Split-Path -Leaf $ZipPath) -cne 'OurHome-Windows-x64.zip') {
        throw 'Historical Windows portable ZIP has an unexpected asset name.'
    }
    Add-Type -AssemblyName System.IO.Compression
    $archive = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') })
        if ($names.Count -eq 0) { throw 'Historical Windows portable ZIP is empty.' }
        $badNames = @($names | Where-Object {
            $_.StartsWith('/') -or $_ -match '^[A-Za-z]:' -or
            @($_.Split('/') | Where-Object { $_ -eq '..' -or $_ -eq '.' }).Count -gt 0
        })
        if ($badNames.Count -gt 0) { throw 'Historical Windows portable ZIP contains an unsafe entry path.' }
        if (@($names | Sort-Object -Unique).Count -ne $names.Count) {
            throw 'Historical Windows portable ZIP contains duplicate entry paths.'
        }
    }
    finally { $archive.Dispose() }
}

function Assert-OurHomeVelopackPackageAndFeed {
    param([Parameter(Mandatory = $true)]$Context)

    $expectedPackageName = "$($Context.WindowsPackageId)-$($Context.Version)-$($Context.WindowsChannel)-full.nupkg"
    if ((Split-Path -Leaf $Context.WindowsPackagePath) -cne $expectedPackageName -or
        (Split-Path -Leaf $Context.WindowsFeedPath) -cne 'releases.win-x64.json') {
        throw 'Velopack package or feed asset name does not match the release version and channel.'
    }
    if (-not (Test-Path -LiteralPath $Context.WindowsPackagePath -PathType Leaf)) { throw 'Velopack full update package is missing.' }
    if (-not (Test-Path -LiteralPath $Context.WindowsFeedPath -PathType Leaf)) { throw 'Velopack update feed is missing.' }

    Add-Type -AssemblyName System.IO.Compression
    $package = [IO.Compression.ZipFile]::OpenRead($Context.WindowsPackagePath)
    try {
        $nuspecEntries = @($package.Entries | Where-Object { $_.FullName -match '^[^/]+\.nuspec$' })
        if ($nuspecEntries.Count -ne 1) { throw 'Velopack package must contain exactly one root nuspec file.' }
        $reader = [IO.StreamReader]::new($nuspecEntries[0].Open())
        try { [xml]$nuspec = $reader.ReadToEnd() }
        finally { $reader.Dispose() }
        $packageId = $nuspec.SelectSingleNode("/*[local-name()='package']/*[local-name()='metadata']/*[local-name()='id']")
        $packageVersion = $nuspec.SelectSingleNode("/*[local-name()='package']/*[local-name()='metadata']/*[local-name()='version']")
        if ($null -eq $packageId -or $packageId.InnerText -cne $Context.WindowsPackageId -or
            $null -eq $packageVersion -or $packageVersion.InnerText -cne $Context.Version) {
            throw 'Velopack package identity or version does not match the release.'
        }
    }
    finally {
        $package.Dispose()
    }

    $feed = Get-Content -Raw -LiteralPath $Context.WindowsFeedPath | ConvertFrom-Json
    $assets = @($feed.Assets)
    if ($assets.Count -ne 1) { throw 'Velopack feed must contain exactly one full package for this release.' }
    $asset = $assets[0]
    $packageName = Split-Path -Leaf $Context.WindowsPackagePath
    $packageSize = [int64](Get-Item -LiteralPath $Context.WindowsPackagePath).Length
    $packageHash = (Get-FileHash -LiteralPath $Context.WindowsPackagePath -Algorithm SHA1).Hash.ToLowerInvariant()
    if ([string]$asset.PackageId -cne $Context.WindowsPackageId -or
        [string]$asset.Version -cne $Context.Version -or
        [string]$asset.Type -cne 'Full' -or
        [string]$asset.FileName -cne $packageName -or
        [int64]$asset.Size -ne $packageSize -or
        ([string]$asset.SHA1).ToLowerInvariant() -cne $packageHash) {
        throw 'Velopack feed entry does not match the full package bytes, package ID, channel, and version.'
    }
}

function Assert-OurHomeVelopackAssets {
    param([Parameter(Mandatory = $true)]$Context)

    Assert-OurHomeWindowsPortableZip -ZipPath $Context.WindowsZipPath
    Assert-OurHomeVelopackPackageAndFeed -Context $Context
}

function Assert-OurHomeHistoricalVelopackAssets {
    param([Parameter(Mandatory = $true)]$Context)

    Assert-OurHomeHistoricalWindowsZip -ZipPath $Context.WindowsZipPath
    Assert-OurHomeVelopackPackageAndFeed -Context $Context
}

function Assert-OurHomeSha256File {
    param(
        [Parameter(Mandatory = $true)][string]$ChecksumPath,
        [Parameter(Mandatory = $true)]$Context
    )

    $lines = @(Get-Content -LiteralPath $ChecksumPath)
    $assets = @(Get-OurHomeReleasePayloadAssets -Context $Context)
    if ($lines.Count -ne $assets.Count) { throw 'SHA256SUMS.txt must contain exactly one entry for every release payload asset.' }

    $expectedNames = @($assets | ForEach-Object { $_.Name })
    $hashes = [ordered]@{}
    foreach ($line in $lines) {
        $match = [regex]::Match($line, '^([A-Fa-f0-9]{64})  ([^\\/:*?"<>|]+)$')
        if (-not $match.Success) { throw 'SHA256SUMS.txt contains an invalid checksum line.' }
        $name = $match.Groups[2].Value
        if ($expectedNames -cnotcontains $name -or $hashes.Contains($name)) {
            throw 'SHA256SUMS.txt contains an unexpected or duplicate asset name.'
        }
        $hashes[$name] = $match.Groups[1].Value.ToLowerInvariant()
    }

    foreach ($asset in $assets) {
        if (-not (Test-Path -LiteralPath $asset.Path -PathType Leaf)) { throw "Release asset is missing: $($asset.Name)." }
        $actual = (Get-FileHash -LiteralPath $asset.Path -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actual -cne $hashes[$asset.Name]) { throw "Release asset checksum mismatch: $($asset.Name)." }
    }

    return [pscustomobject]@{ Hashes = $hashes }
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
