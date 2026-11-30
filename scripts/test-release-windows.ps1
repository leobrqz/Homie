$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$checks = 0
$releaseBuildSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-release.ps1'))
$windowsBuildSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-windows.ps1'))
$updateValidationSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'validate-windows-update.ps1'))
$hostBuildSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-windows-host.mjs'))
$electronBuilderConfig = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\electron-builder.config.cjs'))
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

function New-TestPeBytes {
    param([UInt16]$Machine = 0x8664)
    $bytes = New-Object byte[] 128
    $bytes[0] = 0x4D
    $bytes[1] = 0x5A
    [BitConverter]::GetBytes([int]64).CopyTo($bytes, 0x3C)
    $bytes[64] = 0x50
    $bytes[65] = 0x45
    [BitConverter]::GetBytes([UInt16]0).CopyTo($bytes, 66)
    [BitConverter]::GetBytes($Machine).CopyTo($bytes, 68)
    return ,$bytes
}

function Add-TestZipEntry {
    param([IO.Compression.ZipArchive]$Archive, [string]$Name, [byte[]]$Bytes)
    $entry = $Archive.CreateEntry($Name)
    $stream = $entry.Open()
    try { $stream.Write($Bytes, 0, $Bytes.Length) }
    finally { $stream.Dispose() }
}

Assert-Equal ([regex]::IsMatch($windowsBuildSource, "--noInst")) $true 'Release Velopack build disables installer output'
Assert-Equal ([regex]::IsMatch($updateValidationSource, "--noInst")) $true 'Upgrade fixture disables installer output'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, '\$\(\$context\.WindowsPackageId\)-\$\(\$context\.WindowsChannel\)-Portable\.zip')) $true 'Release build expects the channel-specific Portable ZIP name'
Assert-Equal ([regex]::IsMatch($updateValidationSource, '\$\(\$context\.WindowsPackageId\)-\$\(\$context\.WindowsChannel\)-Portable\.zip')) $true 'Upgrade fixture expects the channel-specific Portable ZIP name'
Assert-Equal ([regex]::IsMatch($updateValidationSource, 'fresh portable ZIP unexpectedly contains a packages directory')) $true 'Upgrade fixture models VPK portable ZIP without initial package state'
Assert-Equal ([regex]::Matches($updateValidationSource, 'Test-Path -LiteralPath \(Join-Path \$script:installRoot ''packages''\)').Count) 1 'Upgrade fixture checks packages only in the fresh archive layout'
Assert-Equal ([regex]::IsMatch($updateValidationSource, 'Velopack update did not replace the installed app with version 2')) $true 'Upgrade fixture verifies package application by resulting app payload'
Assert-Equal ([regex]::IsMatch($updateValidationSource, "'--package'.*PackagePath.*'--norestart'")) $true 'Upgrade fixture directly applies the v2 Full package'
Assert-Equal ([regex]::IsMatch($updateValidationSource, "'--log'.*updateLog.*'--silent'.*'apply'")) $true 'Upgrade fixture isolates the Update.exe apply log in its temporary root'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'Assert-OurHomeReleaseSourceState|git\s+worktree|npm\s+ci|worktree')) $false 'Release orchestrator builds in place without Git gates, worktrees, or dependency reinstall'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'validate-windows-update\.ps1')) $false 'Release orchestrator skips the optional local v1-to-v2 update test'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, 'validate-windows-update\.ps1')) $false 'Windows artifact build skips the optional local v1-to-v2 update test'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, "npm'.*@\('run', 'lint'\)") -and [regex]::IsMatch($releaseBuildSource, "npm'.*@\('test'\)")) $true 'Release orchestrator runs lint and unit tests'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'android:apk') -and [regex]::IsMatch($releaseBuildSource, 'build-windows\.ps1')) $true 'Release orchestrator builds Android and Windows artifacts'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'Stop-Process|taskkill|npm\s+run\s+dev')) $false 'Release orchestrator does not stop or restart a development server'
Assert-Equal ([regex]::IsMatch($electronBuilderConfig, 'dist/shared/\*\*/\*')) $true 'Windows package includes compiled shared modules required by the API'
Assert-Equal ([regex]::IsMatch($hostBuildSource, 'dist", "shared", "pantry\.js')) $true 'Windows host build rejects missing packaged shared modules'

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
$testRoot = Join-Path $tempRoot ("ourhome-windows-release-test-" + [guid]::NewGuid().ToString('N'))
$resolvedTestRoot = [IO.Path]::GetFullPath($testRoot)
$tempPrefix = $tempRoot + [IO.Path]::DirectorySeparatorChar
if (-not $resolvedTestRoot.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $resolvedTestRoot)) {
    throw 'Refusing to create a release test directory outside TEMP or over an existing path.'
}
New-Item -ItemType Directory -Path $resolvedTestRoot | Out-Null

try {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $version = '0.1.4'
    $packageId = 'ourhome'
    $channel = 'win-x64'
    $exe = Join-Path $resolvedTestRoot 'OurHome.exe'
    [IO.File]::WriteAllBytes($exe, (New-TestPeBytes))
    Assert-Equal (Get-OurHomePeMachine -Path $exe) 0x8664 'PE x64 machine parsing'
    [IO.File]::WriteAllBytes($exe, (New-TestPeBytes -Machine 0x014C))
    Assert-Throws { Assert-OurHomeWindowsPayload -PayloadDirectory $resolvedTestRoot | Out-Null } 'x86 Windows host rejected'
    [IO.File]::WriteAllBytes($exe, (New-TestPeBytes))
    Assert-Equal (Assert-OurHomeWindowsPayload -PayloadDirectory $resolvedTestRoot) $exe 'Root Windows executable validation'

    $zipPath = Join-Path $resolvedTestRoot 'OurHome-Windows-x64.zip'
    $zip = [IO.Compression.ZipFile]::Open($zipPath, [IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-TestZipEntry $zip '.portable' ([byte[]]@(1))
        Add-TestZipEntry $zip 'ourhome.exe' (New-TestPeBytes)
        Add-TestZipEntry $zip 'update.exe' ([byte[]]@(1, 2, 3))
        Add-TestZipEntry $zip 'current/OurHome.exe' (New-TestPeBytes)
    }
    finally { $zip.Dispose() }
    Assert-OurHomeWindowsPortableZip -ZipPath $zipPath

    $unsafeZip = Join-Path $resolvedTestRoot 'unsafe.zip'
    $zip = [IO.Compression.ZipFile]::Open($unsafeZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-TestZipEntry $zip '.portable' ([byte[]]@(1))
        Add-TestZipEntry $zip 'ourhome.exe' (New-TestPeBytes)
        Add-TestZipEntry $zip 'update.exe' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/app.exe' ([byte[]]@(1))
        Add-TestZipEntry $zip '../escape.txt' ([byte[]]@(1))
    }
    finally { $zip.Dispose() }
    Assert-Throws { Assert-OurHomeWindowsPortableZip -ZipPath $unsafeZip } 'ZIP path traversal rejected'

    $packagePath = Join-Path $resolvedTestRoot "ourhome-$version-win-x64-full.nupkg"
    $zip = [IO.Compression.ZipFile]::Open($packagePath, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $nuspec = [Text.Encoding]::UTF8.GetBytes("<package><metadata><id>$packageId</id><version>$version</version></metadata></package>")
        Add-TestZipEntry $zip 'ourhome.nuspec' $nuspec
        Add-TestZipEntry $zip 'lib/net8.0/OurHome.dll' ([byte[]]@(1, 2, 3, 4))
    }
    finally { $zip.Dispose() }
    $feedPath = Join-Path $resolvedTestRoot 'releases.win-x64.json'
    $feed = [pscustomobject]@{ Assets = @([pscustomobject]@{
        PackageId = $packageId
        Version = $version
        Type = 'Full'
        FileName = (Split-Path -Leaf $packagePath)
        SHA1 = (Get-FileHash -LiteralPath $packagePath -Algorithm SHA1).Hash.ToLowerInvariant()
        Size = [int64](Get-Item -LiteralPath $packagePath).Length
    }) }
    $zipContext = [pscustomobject]@{
        Version = $version
        WindowsPackageId = $packageId
        WindowsChannel = $channel
        WindowsZipPath = $zipPath
        WindowsPackagePath = $packagePath
        WindowsFeedPath = $feedPath
    }
    $feed | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $feedPath -Encoding utf8
    Assert-OurHomeVelopackAssets -Context $zipContext
    $feed.Assets[0].PackageId = 'another-app'
    $feed | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $feedPath -Encoding utf8
    Assert-Throws { Assert-OurHomeVelopackAssets -Context $zipContext } 'Velopack package ID mismatch rejected'
    $feed.Assets[0].PackageId = $packageId
    $feed.Assets += $feed.Assets[0]
    $feed | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $feedPath -Encoding utf8
    Assert-Throws { Assert-OurHomeVelopackAssets -Context $zipContext } 'Multiple Velopack package entries rejected'

    $context = [pscustomobject]@{
        Version = $version
        WindowsPackageId = $packageId
        WindowsChannel = $channel
        ApkPath = Join-Path $resolvedTestRoot 'ourhome-universal.apk'
        ManifestPath = Join-Path $resolvedTestRoot 'android-update.json'
        WindowsZipPath = $zipPath
        WindowsPackagePath = $packagePath
        WindowsFeedPath = $feedPath
        ChecksumPath = Join-Path $resolvedTestRoot 'SHA256SUMS.txt'
    }
    [IO.File]::WriteAllBytes($context.ApkPath, [byte[]]@(9, 8, 7))
    [IO.File]::WriteAllText($context.ManifestPath, '{}')
    $feed.Assets = @($feed.Assets[0])
    $feed | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $feedPath -Encoding utf8
    Write-OurHomeReleaseChecksums -Context $context
    $checksums = Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -Context $context
    Assert-Equal $checksums.Hashes.Count 5 'Release checksum inventory covers Android and all Windows payloads'
    Add-Content -LiteralPath $context.ChecksumPath -Value ('0' * 64 + '  unexpected.bin')
    Assert-Throws { Assert-OurHomeSha256File -ChecksumPath $context.ChecksumPath -Context $context } 'Unexpected checksum inventory entry rejected'
}
finally {
    if (Test-Path -LiteralPath $resolvedTestRoot) {
        $resolved = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $resolvedTestRoot).Path)
        if ($resolved -cne $resolvedTestRoot -or -not $resolved.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Refusing to remove release test files outside the unique TEMP directory.'
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

Write-Output "Windows release tests passed: $checks checks."
