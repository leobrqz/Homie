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
$androidBuildScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-android.mjs'))
$releaseBuildScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-release.ps1'))
$releaseCommonScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'release-common.ps1'))
$publishReleaseScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'publish-release.ps1'))
$releaseSigningEnvPattern = 'OURHOME_ANDROID_(?:KEYSTORE|KEY_ALIAS|STORE_PASSWORD|KEY_PASSWORD)'
Assert-Equal ([regex]::IsMatch($gradleText, 'signingConfig\s+signingConfigs\.debug')) $true 'Release variant uses the Android SDK debug signing identity'
Assert-Equal ([regex]::IsMatch($gradleText, $releaseSigningEnvPattern)) $false 'Gradle does not require external release signing variables'
Assert-Equal ([regex]::IsMatch($androidBuildScript, $releaseSigningEnvPattern)) $false 'Android build wrapper does not require external signing variables'
Assert-Equal ([regex]::IsMatch($releaseBuildScript + $releaseCommonScript, 'Assert-OurHomeReleaseSigningEnvironment')) $false 'Legacy release signing preflight is absent'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'git.*worktree.*add.*--detach')) $true 'Release build uses a detached temporary worktree'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'Push-Location\s+\$worktreePath')) $true 'Release npm commands run from the temporary worktree'
Assert-Equal ([regex]::IsMatch($releaseBuildScript, 'Assert-OurHomeReleaseSourceState')) $true 'Release build validates clean main before creating a worktree'
Assert-Equal ([regex]::IsMatch($publishReleaseScript, 'Assert-OurHomeReleaseSourceState')) $true 'Publisher retains clean main and origin sync validation'
$windowsWorktreePath = 'C:\Users\Conta\AppData\Local\Temp\ourhome-release-build-check'
$gitWorktreePath = $windowsWorktreePath.Replace('\', '/')
Assert-Equal (Get-OurHomeWorktreeComparisonPath $gitWorktreePath) (Get-OurHomeWorktreeComparisonPath $windowsWorktreePath) 'Git slash paths normalize to the registered Windows worktree path'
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

Write-Output "Release version tests passed: $checks checks."
