$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$checks = 0
$releaseBuildSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-release.ps1'))
$windowsBuildSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-windows.ps1'))
$hostBuildSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-windows-host.mjs'))
$hostSmokeSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'test-windows-host-smoke.ps1'))
$launcherSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\desktop\launcher\OurHome.cs'))
$desktopControlSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\server\desktop-control.ts'))
$desktopControlTests = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\server\desktop-control.test.ts'))
$desktopMainSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\server\main.ts'))
$packageManifest = Get-Content -Raw (Join-Path $PSScriptRoot '..\package.json') | ConvertFrom-Json
$updatesSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\server\desktop-updates.ts'))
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

function Add-MinimalWindowsPayloadFiles {
    param([Parameter(Mandatory = $true)][string]$Root)
    $files = @(
        'resources/runtime/node.exe',
        'homie.cmd',
        'Velopack.dll',
        'Newtonsoft.Json.dll',
        'resources/app/package.json',
        'resources/app/dist/public/index.html',
        'resources/app/dist/server/main.js',
        'resources/app/dist/server/cli.js',
        'resources/app/dist/shared/pantry.js',
        'resources/app/dist/server/migrations/001_core.sql',
        'resources/app/node_modules/fastify/package.json',
        'resources/app/node_modules/better-sqlite3/package.json',
        'resources/app/node_modules/better-sqlite3/build/Release/better_sqlite3.node',
        'resources/app/node_modules/velopack/lib/native/velopack_nodeffi_win_x64_msvc.node'
    )
    foreach ($relativePath in $files) {
        $path = Join-Path $Root ($relativePath.Replace('/', [IO.Path]::DirectorySeparatorChar))
        New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
        [IO.File]::WriteAllText($path, 'fixture')
    }
}

Assert-Equal ([regex]::IsMatch($windowsBuildSource, "--noInst")) $true 'Release Velopack build disables installer output'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, '\$\(\$context\.WindowsPackageId\)-\$\(\$context\.WindowsChannel\)-Portable\.zip')) $true 'Release build expects the channel-specific Portable ZIP name'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, "'--packTitle', 'Homie'.*'--mainExe', 'OurHome.exe'", [Text.RegularExpressions.RegexOptions]::Singleline)) $true 'Velopack uses Homie title while preserving current executable identity'
Assert-Equal ([regex]::IsMatch($hostSmokeSource, "'Homie\.exe', 'OurHome\.exe'")) $true 'Packaged host smoke launches new Homie and legacy OurHome portable stubs'
Assert-Equal ([regex]::IsMatch([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-release.ps1')), 'Homie') -and [regex]::IsMatch($hostBuildSource, 'Homie CLI package is incomplete')) $true 'Build and CLI package diagnostics use current Homie branding'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'Assert-OurHomeReleaseSourceState|git\s+worktree|npm\s+ci|worktree')) $false 'Release orchestrator builds in place without Git gates, worktrees, or dependency reinstall'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, "npm'.*@\('run', 'lint'\)") -and [regex]::IsMatch($releaseBuildSource, "npm'.*@\('test'\)")) $true 'Release orchestrator runs lint and unit tests'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'android:apk') -and [regex]::IsMatch($releaseBuildSource, 'build-windows\.ps1')) $true 'Release orchestrator builds Android and Windows artifacts'
Assert-Equal ([regex]::IsMatch($releaseBuildSource, 'Stop-Process|taskkill|npm\s+run\s+dev')) $false 'Release orchestrator does not stop or restart a development server'
Assert-Equal ($null -eq $packageManifest.devDependencies.electron -and $null -eq $packageManifest.devDependencies.'electron-builder') $true 'Electron and Electron Builder are removed from the project dependencies'
Assert-Equal ([regex]::IsMatch($hostBuildSource, '"fastify".*"@fastify/static".*"@fastify/multipart".*"better-sqlite3".*"selfsigned".*"zod".*"velopack"', [Text.RegularExpressions.RegexOptions]::Singleline)) $true 'Windows package copies the server-only production dependency closure'
Assert-Equal ([regex]::IsMatch($hostBuildSource, 'velopack_nodeffi_win_x64_msvc\.node')) $true 'Windows package retains the x64 Velopack native binding'
Assert-Equal ([regex]::IsMatch($hostBuildSource, 'deps.*sqlite3.*sqlite3', [Text.RegularExpressions.RegexOptions]::Singleline)) $true 'Windows package prunes unused SQLite amalgamation sources'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, 'portableBytes\s+-gt\s+\$portableLimit') -and [regex]::IsMatch($windowsBuildSource, '\$portableLimit\s*=\s*60MB')) $true 'Release build enforces the compressed 60 MiB portable ZIP limit'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, 'CompressedLength') -and [regex]::IsMatch($windowsBuildSource, 'ZIP component')) $true 'Release build reports compressed ZIP component inventory'
Assert-Equal ([regex]::IsMatch($windowsBuildSource, 'test-windows-host-smoke\.ps1') -and [regex]::IsMatch($hostSmokeSource, 'OURHOME_TEST_INSTANCE_SUFFIX') -and [regex]::IsMatch($hostSmokeSource, 'OURHOME_NO_BROWSER')) $true 'Windows release runs a separate, no-browser isolated packaged-host smoke'
Assert-Equal ([regex]::IsMatch($hostSmokeSource, '192\.168\.253\.254') -and [regex]::IsMatch($hostSmokeSource, 'fingerprint') -and [regex]::IsMatch($hostSmokeSource, 'mobile device')) $true 'Windows smoke validates synthetic TLS and mobile-pairing persistence without opening a LAN listener'
Assert-Equal ([regex]::IsMatch($launcherSource, 'CreateOurHomeIcon') -and [regex]::IsMatch($launcherSource, 'NotifyIcon')) $true 'Native launcher uses a branded tray icon'
Assert-Equal ([regex]::IsMatch($launcherSource, 'ResolveDataDirectory') -and [regex]::IsMatch($launcherSource, 'Path\.Combine\(localAppData, "OurHomeData"\)')) $true 'Launcher keeps application data directory independent of OURHOME_DB'
Assert-Equal ([regex]::IsMatch($launcherSource, 'OURHOME_CONTROL/1') -and [regex]::IsMatch($launcherSource, 'READY') -and [regex]::IsMatch($launcherSource, 'STOP') -and [regex]::IsMatch($launcherSource, 'APPLY_STARTED') -and [regex]::IsMatch($launcherSource, 'APPLY_FAILED') -and [regex]::IsMatch($launcherSource, 'BeginApplyFailureRecovery') -and [regex]::IsMatch($launcherSource, 'Could not dispatch launcher exit after APPLY_STARTED[\s\S]*Environment\.Exit\(0\)')) $true 'Native host uses versioned startup/shutdown, recovers synchronous apply failures, and releases files if exit dispatch fails after updater acceptance'
Assert-Equal ([regex]::IsMatch($desktopControlSource, 'coordinateDesktopApply') -and [regex]::IsMatch($desktopMainSource, 'waitForProcessExit\(launcherPid') -and [regex]::IsMatch($desktopControlTests, 'acknowledges apply only after') -and [regex]::IsMatch($desktopControlTests, 'sends an encoded apply failure')) $true 'Update apply ACK waits for updater acceptance and host exit, with success/failure unit coverage'
Assert-Equal ([regex]::IsMatch($launcherSource, 'Velopack\.VelopackApp\.Build\(\)') -and [regex]::IsMatch($launcherSource, 'SetAutoApplyOnStartup\(false\).*Run\(\)', [Text.RegularExpressions.RegexOptions]::Singleline)) $true 'Native host handles Velopack lifecycle hooks without automatic update application'
Assert-Equal ([regex]::IsMatch($launcherSource, '_server\.WaitForExit\(\);[\s\S]*WriteLog\("Node server exited with code " \+ _server\.ExitCode') -and [regex]::IsMatch($launcherSource, 'HasExited && !_exiting && !_applying && !_applyRequested && !_restarting && !_childExitNotified[\s\S]*Node server exited unexpectedly with code')) $true 'Launcher logs only verified stop and unexpected exit codes from the active process'
Assert-Equal ([regex]::IsMatch($hostSmokeSource, "\$devices = @\(Invoke-OurHomeSmokeApi -Method GET -Path '/api/mobile/devices'\)") -and [regex]::IsMatch($hostSmokeSource, 'Node server acknowledged STOPPED') -and [regex]::IsMatch($hostSmokeSource, 'Node server exited with code 0')) $true 'Packaged smoke checks mobile-list persistence and clean STOP acknowledgement'
Assert-Equal ([regex]::IsMatch($updatesSource, 'request\.headers\.origin') -and [regex]::IsMatch($updatesSource, 'x-ourhome-desktop-action') -and [regex]::IsMatch($updatesSource, 'startsWith\("x-forwarded-"\)')) $true 'Updater endpoints enforce same-origin Host and CSRF checks'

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
    Add-MinimalWindowsPayloadFiles -Root $resolvedTestRoot
    Assert-Equal (Assert-OurHomeWindowsPayload -PayloadDirectory $resolvedTestRoot) $exe 'Root Windows executable validation'

    $zipPath = Join-Path $resolvedTestRoot 'Homie-Windows-x64.zip'
    $zip = [IO.Compression.ZipFile]::Open($zipPath, [IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-TestZipEntry $zip '.portable' ([byte[]]@(1))
        Add-TestZipEntry $zip 'ourhome.exe' (New-TestPeBytes)
        Add-TestZipEntry $zip 'update.exe' ([byte[]]@(1, 2, 3))
        Add-TestZipEntry $zip 'current/OurHome.exe' (New-TestPeBytes)
        Add-TestZipEntry $zip 'current/Velopack.dll' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/Newtonsoft.Json.dll' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/runtime/node.exe' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/app/package.json' ([Text.Encoding]::UTF8.GetBytes('{}'))
        Add-TestZipEntry $zip 'current/resources/app/dist/public/index.html' ([Text.Encoding]::UTF8.GetBytes('<div id="root"></div>'))
        Add-TestZipEntry $zip 'current/resources/app/dist/server/main.js' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/app/dist/server/cli.js' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/homie.cmd' ([Text.Encoding]::ASCII.GetBytes('@echo off'))
        Add-TestZipEntry $zip 'current/resources/app/dist/shared/pantry.js' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/app/dist/server/migrations/001_core.sql' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/app/node_modules/fastify/package.json' ([Text.Encoding]::UTF8.GetBytes('{}'))
        Add-TestZipEntry $zip 'current/resources/app/node_modules/zod/v4/locales/en.js' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/app/node_modules/better-sqlite3/package.json' ([Text.Encoding]::UTF8.GetBytes('{}'))
        Add-TestZipEntry $zip 'current/resources/app/node_modules/better-sqlite3/build/Release/better_sqlite3.node' ([byte[]]@(1))
        Add-TestZipEntry $zip 'current/resources/app/node_modules/velopack/lib/native/velopack_nodeffi_win_x64_msvc.node' ([byte[]]@(1))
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
    $feed.Assets = @($feed.Assets[0])
    $feed | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $feedPath -Encoding utf8

    $oversizedCandidateZip = Join-Path $resolvedTestRoot 'oversized-candidate.zip'
    Copy-Item -LiteralPath $zipPath -Destination $oversizedCandidateZip
    $oversizedArchive = [IO.Compression.ZipFile]::Open($oversizedCandidateZip, [IO.Compression.ZipArchiveMode]::Update)
    try {
        $oversizedEntry = $oversizedArchive.CreateEntry('current/oversized-test-payload.bin', [IO.Compression.CompressionLevel]::NoCompression)
        $oversizedStream = $oversizedEntry.Open()
        try {
            $padding = New-Object byte[] 65536
            $remaining = [int64](60MB + 1024)
            while ($remaining -gt 0) {
                $writeLength = [int][Math]::Min($padding.Length, $remaining)
                $oversizedStream.Write($padding, 0, $writeLength)
                $remaining -= $writeLength
            }
        }
        finally { $oversizedStream.Dispose() }
    }
    finally { $oversizedArchive.Dispose() }
    $oversizedContext = [pscustomobject]@{
        Version = $version
        WindowsPackageId = $packageId
        WindowsChannel = $channel
        WindowsZipPath = $oversizedCandidateZip
        WindowsPackagePath = $packagePath
        WindowsFeedPath = $feedPath
    }
    Assert-Equal ((Get-Item -LiteralPath $oversizedCandidateZip).Length -gt 60MB) $true 'Oversized candidate ZIP fixture exceeds the current portable size limit'
    Assert-Throws { Assert-OurHomeVelopackAssets -Context $oversizedContext } 'Candidate ZIP over 60 MiB remains rejected'

    $context = [pscustomobject]@{
        Version = $version
        WindowsPackageId = $packageId
        WindowsChannel = $channel
        ApkName = 'homie-universal.apk'
        ApkPath = Join-Path $resolvedTestRoot 'homie-universal.apk'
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
