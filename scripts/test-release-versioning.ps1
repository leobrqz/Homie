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

Assert-Equal (Compare-OurHomeSemVer '0.2.0' '0.1.999') 1 'Minor version comparison'
Assert-Equal (Compare-OurHomeSemVer '1.0.0' '0.999.999') 1 'Major version comparison'
Assert-Equal (Compare-OurHomeSemVer '0.1.0' '0.1.0') 0 'Equal version comparison'
Assert-Equal (Compare-OurHomeSemVer '0.1.999' '0.2.0') -1 'Older version comparison'
Assert-Equal ((ConvertFrom-OurHomeSemVer '0.1.0').VersionCode) 1001 'Deterministic Android versionCode'

$gradleText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\android\app\build.gradle'))
$gradleText = $gradleText.Replace("`r`n", "`n").Replace("`r", "`n")
$androidBuildScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-android.mjs'))
$releaseBuildScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-release.ps1'))
$windowsBuildScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-windows.ps1'))
$releaseCommonScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'release-common.ps1'))
$publishReleaseScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'publish-release.ps1'))
$releaseSigningEnvPattern = 'OURHOME_ANDROID_(?:KEYSTORE|KEY_ALIAS|STORE_PASSWORD|KEY_PASSWORD)'
Assert-Equal ([regex]::IsMatch($gradleText, 'signingConfig\s+signingConfigs\.debug')) $true 'Release variant uses the Android SDK debug signing identity'
Assert-Equal ([regex]::IsMatch($gradleText, $releaseSigningEnvPattern)) $false 'Gradle does not require external release signing variables'
Assert-Equal ([regex]::IsMatch($androidBuildScript, $releaseSigningEnvPattern)) $false 'Android build wrapper does not require external signing variables'
Assert-Equal ([regex]::IsMatch($releaseBuildScript + $releaseCommonScript, 'Assert-OurHomeReleaseSigningEnvironment')) $false 'Legacy release signing preflight is absent'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'worktree|git\s+|npm\s+ci|Assert-OurHomeReleaseSourceState')) $false 'Release build uses the current checkout without Git state gates, worktrees, or dependency reinstall'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'Test-Path.*node_modules')) $true 'Release build requires existing project dependencies'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, "npm'.*@\('run', 'lint'\)") -and [regex]::IsMatch($releaseBuildScript, "npm'.*@\('test'\)")) $true 'Release build runs lint and tests in the current checkout'
Assert-Equal ([regex]::IsMatch($publishReleaseScript, 'Assert-OurHomeReleaseSourceState')) $true 'Publisher retains clean main and origin sync validation'
Assert-Equal ($publishReleaseScript.Contains('$title = "Homie $($context.Tag)"') -and $publishReleaseScript.Contains('gh api "repos/$repositorySlug" --jq .id') -and $publishReleaseScript.Contains('1466732757')) $true 'Publisher titles releases Homie and checks stable repository identity'
$previousBlockStart = $publishReleaseScript.IndexOf('$previousTag = [string]$priorReleases[0].tagName')
$previousBlockEnd = $publishReleaseScript.IndexOf('$remoteTagOutput = & git', $previousBlockStart)
if ($previousBlockStart -lt 0 -or $previousBlockEnd -le $previousBlockStart) { throw 'Previous-release Android baseline block was not found.' }
$previousReleaseBlock = $publishReleaseScript.Substring($previousBlockStart, $previousBlockEnd - $previousBlockStart)
$previousApkDownloadCount = [regex]::Matches($previousReleaseBlock, "'release', 'download'").Count
$downloadsOnlyPreviousApk = $previousReleaseBlock.Contains('$previousTag, ''--pattern'', $previousAssetName') -and $previousReleaseBlock.Contains('Get-OurHomeApkAssetNameForVersion $previousVersion.Version')
$previousWindowsAccess = [regex]::IsMatch($previousReleaseBlock, 'Windows|release view|--json assets|android-update\.json|SHA256SUMS|Assert-OurHomeVelopackAssets|Assert-OurHomeHistoricalVelopackAssets')
Assert-Equal ($previousApkDownloadCount -eq 1 -and $downloadsOnlyPreviousApk -and -not $previousWindowsAccess -and ([regex]::Matches($publishReleaseScript, 'Assert-OurHomeVelopackAssets\s+-Context')).Count -eq 2) $true 'Publisher checks only the previous APK baseline; local candidate and downloaded draft retain strict Windows validation'
$releaseCommonText = $releaseCommonScript
Assert-Equal ([regex]::IsMatch($releaseCommonText, "WindowsPackageId = 'ourhome'")) $true 'Windows package identity is fixed'
Assert-Equal ([regex]::IsMatch($releaseCommonText, "WindowsChannel = 'win-x64'")) $true 'Windows Velopack channel is fixed'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'build-windows\.ps1')) $true 'Release build integrates Windows packaging'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'Get-OurHomeWindowsBuildTools')) $true 'ValidateOnly checks Windows build prerequisites'
Assert-Equal ([regex]::IsMatch($releaseCommonText, 'process\.arch') -and [regex]::IsMatch($releaseCommonText, "Node.js must be the x64 build")) $true 'Windows prerequisite check requires x64 Node.js'
Assert-Equal ([regex]::IsMatch($releaseCommonText, "\.NET SDK 8 is required for Velopack packaging")) $true 'Windows prerequisite check requires .NET SDK 8'
$packageLockText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\package-lock.json'))
$velopackPackageMatch = [regex]::Match($packageLockText, '(?s)"node_modules/velopack"\s*:\s*\{.*?"version"\s*:\s*"([^"]+)"')
if (-not $velopackPackageMatch.Success) { throw 'Pinned Velopack package version was not found in package-lock.json.' }
$lockedVpkVersion = $velopackPackageMatch.Groups[1].Value
$vpkVersionDeclaration = [regex]::Escape("`$vpkVersion = '$lockedVpkVersion'")
Assert-Equal ([regex]::IsMatch($windowsBuildScript, $vpkVersionDeclaration)) $true 'VPK CLI matches locked Velopack app package version'
$releasePayloadAssetCount = ([regex]::Matches($releaseCommonText, '\[pscustomobject\]@\{ Name =')).Count
Assert-Equal $releasePayloadAssetCount 5 'Checksum inventory covers exactly five non-checksum assets'
$expectedReleaseNames = @('homie-universal.apk', 'android-update.json', 'Homie-Windows-x64.zip', "ourhome-$((Get-Content -Raw (Join-Path $PSScriptRoot '..\package.json') | ConvertFrom-Json).version)-win-x64-full.nupkg", 'releases.win-x64.json', 'SHA256SUMS.txt')
Assert-Equal $expectedReleaseNames.Count 6 'Publisher release set contains exactly six assets'
Assert-Equal ([regex]::IsMatch($releaseCommonText, 'WindowsPackagePath\s*=\s*Join-Path\s+\$root\s+"dist\\ourhome-')) $true 'Release assets use the canonical lowercase Velopack package filename in root dist'
$gradleSemverMatch = [regex]::Match($gradleText, '(?m)^def semver = appVersion =~ /(.+)/$')
if (-not $gradleSemverMatch.Success) { throw 'Gradle stable SemVer validation pattern was not found.' }
$gradleSemverPattern = $gradleSemverMatch.Groups[1].Value
Assert-Equal ([regex]::IsMatch('0.1.0', $gradleSemverPattern)) $true 'Gradle accepts stable SemVer'
Assert-Equal ([regex]::IsMatch('01.2.3', $gradleSemverPattern)) $false 'Gradle rejects leading-zero major'
Assert-Equal ([regex]::IsMatch('1.02.3', $gradleSemverPattern)) $false 'Gradle rejects leading-zero minor'
Assert-Equal ([regex]::IsMatch('1.2.03', $gradleSemverPattern)) $false 'Gradle rejects leading-zero patch'

Assert-OurHomeReleaseVersionIsNewer -CandidateVersion '0.2.0' -CandidateVersionCode 2001 -PreviousVersion '0.1.0' -PreviousVersionCode 1001
$checks++
Assert-Throws { Assert-OurHomeReleaseVersionIsNewer -CandidateVersion '0.1.0' -CandidateVersionCode 1001 -PreviousVersion '0.2.0' -PreviousVersionCode 2001 } 'SemVer rollback'
Assert-Throws { Assert-OurHomeReleaseVersionIsNewer -CandidateVersion '0.1.0' -CandidateVersionCode 1001 -PreviousVersion '0.1.0' -PreviousVersionCode 1001 } 'Duplicate published version'
Assert-Throws { Assert-OurHomeReleaseVersionIsNewer -CandidateVersion '0.2.0' -CandidateVersionCode 1000 -PreviousVersion '0.1.0' -PreviousVersionCode 1001 } 'Non-monotonic Android versionCode'
Assert-Throws { Assert-OurHomeReleaseVersionIsNewer -CandidateVersion '0.2.0' -CandidateVersionCode 2001 -PreviousVersion '0.1.0' -PreviousVersionCode 1002 } 'Previous tag/APK version mismatch'
Assert-Throws { ConvertFrom-OurHomeSemVer '01.2.3' } 'Leading-zero major'
Assert-Throws { ConvertFrom-OurHomeSemVer '1.02.3' } 'Leading-zero minor'
Assert-Throws { ConvertFrom-OurHomeSemVer '1.2.03' } 'Leading-zero patch'

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$missingTag = '__ourhome-test-tag-does-not-exist__'
Assert-Equal (Get-OurHomeLocalTagObject -RepositoryRoot $repositoryRoot -Tag $missingTag) $null 'Absent local tag is reported without an error'
$annotatedTag = Get-OurHomeLocalTagObject -RepositoryRoot $repositoryRoot -Tag 'v0.1.0'
Assert-Equal $annotatedTag 'tag' 'Annotated local tag is detected'
Assert-Equal (Assert-OurHomeLocalTagState -ObjectType 'tag' -ResolvedCommit ('a' * 40) -ExpectedCommit ('a' * 40)) $true 'Annotated tag pointing to expected commit is accepted'
Assert-Throws { Assert-OurHomeLocalTagState -ObjectType 'commit' -ResolvedCommit ('a' * 40) -ExpectedCommit ('a' * 40) } 'Lightweight tag is rejected'
Assert-Throws { Assert-OurHomeLocalTagState -ObjectType 'tag' -ResolvedCommit ('a' * 40) -ExpectedCommit ('b' * 40) } 'Annotated tag on another commit is rejected'
$releaseEntries = @(
    [pscustomobject]@{ tagName = 'v0.1.0'; isDraft = $false },
    [pscustomobject]@{ tagName = 'v0.1.1'; isDraft = $true }
)
Assert-Equal (Select-OurHomeReleaseListEntry -Entries $releaseEntries -Tag 'v0.1.1').tagName 'v0.1.1' 'Existing release is selected by exact tag'
Assert-Equal (Select-OurHomeReleaseListEntry -Entries $releaseEntries -Tag 'v0.1.2').Count 0 'Absent release is represented by an empty selection'
Assert-Equal (Get-OurHomeApkAssetNameForVersion '0.1.14') 'ourhome-universal.apk' 'Previous stable release selects the legacy APK asset exactly'
Assert-Equal (Get-OurHomeApkAssetNameForVersion '0.1.15') 'homie-universal.apk' 'Current stable release selects the Homie APK asset exactly'
Assert-Equal (Get-OurHomeApkAssetNameForVersion '0.2.0') 'homie-universal.apk' 'Future stable releases keep the Homie APK asset name'

Write-Output "Release version tests passed: $checks checks."
