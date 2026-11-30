[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$PayloadDirectory,
    [Parameter(Mandatory = $true)][string]$VpkPath
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

$context = Get-OurHomeReleaseContext
if (-not (Test-Path -LiteralPath $VpkPath -PathType Leaf)) { throw 'Pinned Velopack CLI is missing.' }
Assert-OurHomeWindowsPayload -PayloadDirectory $PayloadDirectory | Out-Null

function Get-FreeLoopbackPort {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        return [int]$listener.LocalEndpoint.Port
    }
    finally { $listener.Stop() }
}

function Invoke-OurHomeApi {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('GET', 'POST', 'PATCH')][string]$Method,
        [Parameter(Mandatory = $true)][string]$Path,
        $Body,
        [string]$MemberId
    )

    $request = @{
        Uri = "http://127.0.0.1:$script:apiPort$Path"
        Method = $Method
        UseBasicParsing = $true
        TimeoutSec = 5
    }
    if ($PSBoundParameters.ContainsKey('Body')) {
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 8 -Compress
    }
    if ($MemberId) { $request.Headers = @{ 'X-OurHome-Member-Id' = $MemberId } }
    return Invoke-RestMethod @request
}

function Start-OurHomeHost {
    param([Parameter(Mandatory = $true)][string]$Executable)

    $script:launcherProcess = Start-Process -FilePath $Executable -WorkingDirectory $script:installRoot -PassThru -WindowStyle Hidden
    $expectedAppPath = [IO.Path]::GetFullPath((Join-Path $script:installRoot 'current\OurHome.exe'))
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    $launcherExitAt = $null
    $lastError = 'A API ainda nÃ£o respondeu.'
    while ([DateTime]::UtcNow -lt $deadline) {
        $processInfo = Get-CimInstance -ClassName Win32_Process -Filter "Name='OurHome.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.ExecutablePath -and [IO.Path]::GetFullPath($_.ExecutablePath) -ieq $expectedAppPath } |
            Select-Object -First 1
        if ($processInfo) { $script:hostProcess = Get-Process -Id $processInfo.ProcessId -ErrorAction SilentlyContinue }
        $script:launcherProcess.Refresh()
        if ($script:launcherProcess.HasExited -and -not $script:hostProcess) {
            if (-not $launcherExitAt) { $launcherExitAt = [DateTime]::UtcNow }
            if (([DateTime]::UtcNow - $launcherExitAt).TotalSeconds -ge 5) {
                throw "Velopack launcher encerrou sem iniciar current\OurHome.exe (exit $($script:launcherProcess.ExitCode))."
            }
        }
        if (-not $script:hostProcess) { Start-Sleep -Milliseconds 250; continue }
        $script:hostProcess.Refresh()
        if ($script:hostProcess.HasExited) { throw "Host OurHome encerrou durante a inicializaÃ§Ã£o (exit $($script:hostProcess.ExitCode))." }
        try {
            $contextResponse = Invoke-OurHomeApi -Method GET -Path '/api/local-context'
            if ($contextResponse -and $contextResponse.PSObject.Properties.Name -contains 'setupRequired') {
                $page = Invoke-WebRequest -Uri "http://127.0.0.1:$script:apiPort/" -UseBasicParsing -TimeoutSec 5
                if ($page.StatusCode -eq 200 -and $page.Content.Contains('<div id="root"></div>')) {
                    $script:launcherProcess.Refresh()
                    if (-not $script:launcherProcess.HasExited -and $script:launcherProcess.Id -eq $script:hostProcess.Id) {
                        throw 'Velopack launcher handle unexpectedly refers to the application child process.'
                    }
                    return
                }
            }
        }
        catch { $lastError = $_.Exception.Message }
        Start-Sleep -Milliseconds 250
    }
    throw "Host OurHome nÃ£o iniciou a API/interface em loopback:$script:apiPort ($lastError)."
}

function Stop-OurHomeHost {
    if ($script:hostProcess) {
        $script:hostProcess.Refresh()
        if ($script:hostProcess.HasExited) {
            throw "OurHome encerrou inesperadamente antes do pedido de fechamento gracioso (exit $($script:hostProcess.ExitCode))."
        }
        if (-not $script:hostProcess.CloseMainWindow()) {
            throw 'NÃ£o foi possÃ­vel solicitar fechamento gracioso da janela do OurHome.'
        }
        if (-not $script:hostProcess.WaitForExit(25000)) {
            throw 'OurHome nÃ£o encerrou graciosamente apÃ³s fechar a janela.'
        }
        $script:hostProcess.Refresh()
        if (-not $script:hostProcess.HasExited -or $script:hostProcess.ExitCode -ne 0) {
            throw "OurHome nÃ£o concluiu um fechamento limpo (exit $($script:hostProcess.ExitCode))."
        }
        $script:hostProcess = $null
    }

    if ($script:launcherProcess) {
        $script:launcherProcess.Refresh()
        if (-not $script:launcherProcess.HasExited -and -not $script:launcherProcess.WaitForExit(10000)) {
            throw 'O launcher Velopack nÃ£o encerrou depois do fechamento graciosamente do host.'
        }
        if (-not $script:launcherProcess.HasExited) { throw 'O launcher Velopack permaneceu ativo apÃ³s a instÃ¢ncia do host encerrar.' }
        $script:launcherProcess = $null
    }
}

function Stop-OnlyTestInstallProcess {
    param([Parameter(Mandatory = $true)][System.Diagnostics.Process]$Process)

    try {
        $Process.Refresh()
        if ($Process.HasExited) { return }
        $processInfo = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($Process.Id)" -ErrorAction SilentlyContinue
        if (-not $processInfo -or -not $processInfo.ExecutablePath) { return }
        $actualPath = [IO.Path]::GetFullPath($processInfo.ExecutablePath)
        $installPrefix = [IO.Path]::GetFullPath($script:installRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
        if (-not $actualPath.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Refusing to stop a process outside this test installation tree.'
        }
        $Process.Kill()
        if (-not $Process.WaitForExit(10000)) { throw "Isolated OurHome process $($Process.Id) remained active after forced cleanup." }
    }
    catch { Write-Warning "Could not clean up a process from the isolated test install: $($_.Exception.Message)" }
}

function Get-TestInstallProcesses {
    if (-not (Test-Path -LiteralPath $script:installRoot)) { return @() }
    $installPrefix = [IO.Path]::GetFullPath($script:installRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    return @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Where-Object {
        $_.ExecutablePath -and [IO.Path]::GetFullPath($_.ExecutablePath).StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)
    })
}

function Invoke-HostPersistenceHelper {
    param(
        [Parameter(Mandatory = $true)][string]$NodeExecutable,
        [Parameter(Mandatory = $true)][string]$Mode
    )

    $result = @(& $NodeExecutable $script:helperPath $script:appRoot $Mode 2>&1)
    if ($LASTEXITCODE -ne 0) { throw "OurHome persistence helper failed in '$Mode' mode: $($result -join ' ')" }
    $json = @($result | Where-Object { $_ -is [string] -and $_.Trim().StartsWith('{') } | Select-Object -Last 1)
    if ($json.Count -ne 1) { throw "OurHome persistence helper returned no JSON in '$Mode' mode." }
    return ($json[0] | ConvertFrom-Json)
}

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
$testRoot = Join-Path $tempRoot ("ourhome-velopack-update-test-" + [guid]::NewGuid().ToString('N'))
$resolvedTestRoot = [IO.Path]::GetFullPath($testRoot)
$tempPrefix = $tempRoot + [IO.Path]::DirectorySeparatorChar
if (-not $resolvedTestRoot.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $resolvedTestRoot)) {
    throw 'Refusing to create the Velopack update test outside TEMP or over an existing path.'
}
New-Item -ItemType Directory -Path $resolvedTestRoot | Out-Null

$script:hostProcess = $null
$script:launcherProcess = $null
$script:originalEnvironment = @{
    LOCALAPPDATA = $env:LOCALAPPDATA
    OURHOME_DATA_DIR = $env:OURHOME_DATA_DIR
    OURHOME_LEGACY_TLS_DIR = $env:OURHOME_LEGACY_TLS_DIR
    OURHOME_DB = $env:OURHOME_DB
    OURHOME_API_PORT = $env:OURHOME_API_PORT
}
try {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $script:dataRoot = Join-Path $resolvedTestRoot 'user-profile'
    $script:appDataDirectory = Join-Path $script:dataRoot 'OurHomeData'
    $script:profileDirectory = Join-Path $script:appDataDirectory 'profile'
    $script:tlsDirectory = Join-Path $script:appDataDirectory 'tls'
    $script:legacyTlsDirectory = Join-Path $resolvedTestRoot 'legacy-tls-empty'
    $script:databasePath = Join-Path $script:appDataDirectory 'ourhome.sqlite'
    New-Item -ItemType Directory -Path $script:dataRoot,$script:legacyTlsDirectory -Force | Out-Null

    $script:apiPort = Get-FreeLoopbackPort
    $env:LOCALAPPDATA = $script:dataRoot
    $env:OURHOME_DATA_DIR = $script:appDataDirectory
    $env:OURHOME_LEGACY_TLS_DIR = $script:legacyTlsDirectory
    $env:OURHOME_DB = $script:databasePath
    $env:OURHOME_API_PORT = [string]$script:apiPort

    $script:installRoot = Join-Path $resolvedTestRoot 'installed-app'
    $versions = @('1.0.0', '1.0.1')
    $outputs = @()
    foreach ($index in 0..1) {
        $version = $versions[$index]
        $versionRoot = Join-Path $resolvedTestRoot "version-$index"
        $packageDirectory = Join-Path $versionRoot 'payload'
        $outputDirectory = Join-Path $versionRoot 'output'
        New-Item -ItemType Directory -Path $packageDirectory,$outputDirectory -Force | Out-Null
        foreach ($payloadItem in Get-ChildItem -LiteralPath $PayloadDirectory -Force) {
            Copy-Item -LiteralPath $payloadItem.FullName -Destination $packageDirectory -Recurse -Force
        }
        [IO.File]::WriteAllText((Join-Path $packageDirectory 'release-marker.txt'), "release-$version", [Text.UTF8Encoding]::new($false))
        Invoke-OurHomeCommand -FilePath $VpkPath -ArgumentList @(
            'pack', '--packId', $context.WindowsPackageId, '--packVersion', $version,
            '--packDir', $packageDirectory, '--mainExe', 'OurHome.exe', '--runtime', 'win-x64',
            '--channel', $context.WindowsChannel, '--outputDir', $outputDirectory, '--delta', 'None', '--noInst'
        ) -FailureMessage "Could not package local update test version $version"
        $packagePath = Join-Path $outputDirectory "$($context.WindowsPackageId)-$version-$($context.WindowsChannel)-full.nupkg"
        $portablePath = Join-Path $outputDirectory "$($context.WindowsPackageId)-$($context.WindowsChannel)-Portable.zip"
        if (-not (Test-Path -LiteralPath $packagePath -PathType Leaf) -or -not (Test-Path -LiteralPath $portablePath -PathType Leaf)) {
            throw "Velopack did not produce a Full package and Portable ZIP for test version $version."
        }
        $expectedOutputNames = @(
            (Split-Path -Leaf $packagePath),
            (Split-Path -Leaf $portablePath),
            'releases.win-x64.json',
            'assets.win-x64.json',
            'RELEASES-win-x64'
        )
        $actualOutputNames = @(Get-ChildItem -LiteralPath $outputDirectory -File | ForEach-Object { $_.Name })
        $actualOutputSet = (@($actualOutputNames | Sort-Object) -join "`n")
        $expectedOutputSet = (@($expectedOutputNames | Sort-Object) -join "`n")
        if ($actualOutputSet -cne $expectedOutputSet) {
            throw "Velopack update fixture output for $version must contain only ZIP, Full package, and feed."
        }
        $outputs += [pscustomobject]@{ Version = $version; PackagePath = $packagePath; PortablePath = $portablePath }
    }

    New-Item -ItemType Directory -Path $script:installRoot | Out-Null
    $archive = [IO.Compression.ZipFile]::OpenRead($outputs[0].PortablePath)
    try {
        $entryNames = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') })
        if (@($entryNames | Where-Object { $_ -ieq 'OurHome.exe' }).Count -ne 1 -or
            @($entryNames | Where-Object { $_ -ieq 'Update.exe' }).Count -ne 1 -or
            @($entryNames | Where-Object { $_ -ceq '.portable' }).Count -ne 1 -or
            @($entryNames | Where-Object { $_ -match '^current/OurHome\.exe$' -or $_ -match '^current/ourhome\.exe$' }).Count -ne 1) {
            throw 'Initial Velopack portable ZIP is missing its launchers.'
        }
        if (@($entryNames | Sort-Object -Unique).Count -ne $entryNames.Count) { throw 'Initial portable ZIP contains duplicate paths.' }
        foreach ($entry in $archive.Entries) {
            $relative = $entry.FullName.Replace('\', '/')
            if ($relative.StartsWith('/') -or $relative -match '^[A-Za-z]:' -or
                @($relative.Split('/') | Where-Object { $_ -eq '..' -or $_ -eq '.' }).Count -gt 0) {
                throw 'Initial portable ZIP contains an unsafe path.'
            }
            $destination = [IO.Path]::GetFullPath((Join-Path $script:installRoot ($relative.Replace('/', [IO.Path]::DirectorySeparatorChar))))
            $installPrefix = [IO.Path]::GetFullPath($script:installRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
            if (-not $destination.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Portable ZIP entry escapes the test install root.' }
            if ($entry.FullName.EndsWith('/')) {
                New-Item -ItemType Directory -Path $destination -Force | Out-Null
                continue
            }
            New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
            $sourceStream = $entry.Open()
            $destinationStream = [IO.File]::Create($destination)
            try { $sourceStream.CopyTo($destinationStream) }
            finally { $destinationStream.Dispose(); $sourceStream.Dispose() }
        }
    }
    finally { $archive.Dispose() }

    $script:appRoot = Join-Path $script:installRoot 'current\resources\app'
    $script:helperPath = Join-Path $resolvedTestRoot 'host-persistence-helper.mjs'
    $helperSource = @'
import { pathToFileURL } from "node:url";
import { resolve, join } from "node:path";
const app = resolve(process.argv[2]);
const mode = process.argv[3];
const load = (path) => import(pathToFileURL(path).href);
const { loadOrCreateCertificate, LanServerController } = await load(join(app, "dist/server/mobile/lan-server.js"));
const { MobileAccess } = await load(join(app, "dist/server/mobile/mobile-access.js"));
const { openDatabase } = await load(join(app, "dist/server/core/db.js"));
const address = "192.168.253.254";
if (mode === "create") {
  const db = openDatabase(process.env.OURHOME_DB);
  try {
    const access = new MobileAccess(db);
    const controller = new LanServerController(
      access,
      async () => ({ listen: async () => `https://${address}:3032`, close: async () => {} }),
      () => [{ address, name: "synthetic-loopback-fixture" }],
      undefined,
      () => ({ start: async () => {}, close: async () => {} }),
    );
    await controller.start(address);
    const pairing = controller.createPairing("Synthetic update test phone");
    const accepted = access.exchangePairingCode(pairing.code, pairing.suggestedDeviceLabel);
    if (!accepted) throw new Error("Synthetic pairing exchange failed.");
    await controller.stop();
    console.log(JSON.stringify({ fingerprint: pairing.certificateSha256, deviceId: accepted.deviceId }));
  } finally { db.close(); }
} else {
  const identity = await loadOrCreateCertificate(address);
  console.log(JSON.stringify({ fingerprint: identity.fingerprint }));
}
'@
    [IO.File]::WriteAllText($script:helperPath, $helperSource, [Text.UTF8Encoding]::new($false))

    if (@(Get-ChildItem -LiteralPath $script:legacyTlsDirectory -Force).Count -ne 0) {
        throw 'The isolated legacy TLS directory unexpectedly contains an identity; refusing to continue.'
    }

    $exe = Join-Path $script:installRoot 'OurHome.exe'
    if ((Get-Content -Raw -LiteralPath (Join-Path $script:installRoot 'current\release-marker.txt')).Trim() -cne 'release-1.0.0') {
        throw 'Portable package v1 was not installed as expected.'
    }
    if (Test-Path -LiteralPath (Join-Path $script:installRoot 'packages')) {
        throw 'The fresh portable ZIP unexpectedly contains a packages directory.'
    }
    Start-OurHomeHost -Executable $exe
    $initial = Invoke-OurHomeApi -Method GET -Path '/api/local-context'
    if (-not $initial.setupRequired) { throw 'Isolated test database unexpectedly contains existing household data.' }
    $created = Invoke-OurHomeApi -Method POST -Path '/api/setup' -Body @{
        householdName = 'Synthetic update household'
        memberName = 'Update test member'
        timezone = 'UTC'
    }
    $memberId = [string]$created.context.memberId
    $savedSettings = Invoke-OurHomeApi -Method PATCH -Path '/api/household' -MemberId $memberId -Body @{
        name = 'Synthetic household settings'
        timezone = 'Pacific/Auckland'
    }
    if ($savedSettings.context.householdName -cne 'Synthetic household settings' -or $savedSettings.context.timezone -cne 'Pacific/Auckland') {
        throw 'Household settings were not persisted by the host API.'
    }
    Stop-OurHomeHost

    $userSettingMarker = Join-Path $script:profileDirectory 'update-validation-settings.json'
    New-Item -ItemType Directory -Path $script:profileDirectory -Force | Out-Null
    [IO.File]::WriteAllText($userSettingMarker, '{"theme":"synthetic-update-test","layout":"compact"}', [Text.UTF8Encoding]::new($false))
    $profileHash = (Get-FileHash -LiteralPath $userSettingMarker -Algorithm SHA256).Hash

    $runtimeNode = Join-Path $script:installRoot 'current\resources\runtime\node.exe'
    $pairing = Invoke-HostPersistenceHelper -NodeExecutable $runtimeNode -Mode 'create'
    $tlsIdentityPath = Join-Path $script:tlsDirectory '192.168.253.254.identity.json'
    if (-not (Test-Path -LiteralPath $tlsIdentityPath -PathType Leaf)) { throw 'Application TLS identity was not persisted under OURHOME_DATA_DIR.' }
    if (-not (Test-Path -LiteralPath $script:databasePath -PathType Leaf)) { throw 'Application database was not created at OURHOME_DB.' }
    if (-not (Test-Path -LiteralPath $script:profileDirectory -PathType Container)) { throw 'Electron profile was not created under LOCALAPPDATA\OurHomeData.' }
    $tlsHash = (Get-FileHash -LiteralPath $tlsIdentityPath -Algorithm SHA256).Hash
    Start-OurHomeHost -Executable $exe
    $contextResponse = Invoke-OurHomeApi -Method GET -Path '/api/local-context'
    if ($contextResponse.context.householdName -cne 'Synthetic household settings' -or $contextResponse.context.timezone -cne 'Pacific/Auckland') {
        throw 'Packaged host did not read household settings from the isolated OURHOME_DB.'
    }
    $devices = @(Invoke-OurHomeApi -Method GET -Path '/api/mobile/devices')
    if (@($devices | Where-Object { $_.id -ceq $pairing.deviceId -and $_.label -ceq 'Synthetic update test phone' }).Count -ne 1) {
        throw 'Packaged host API did not read the synthetic mobile pairing from its database.'
    }
    Stop-OurHomeHost

    $updateExe = Join-Path $script:installRoot 'Update.exe'
    $updateLog = Join-Path $resolvedTestRoot 'velopack-update.log'
    Invoke-OurHomeCommand -FilePath $updateExe -ArgumentList @(
        '--log', $updateLog, '--silent', 'apply', '--rootDir', $script:installRoot,
        '--package', $outputs[1].PackagePath, '--norestart'
    ) -FailureMessage 'Velopack Update.exe could not apply the v2 Full package'
    $updateDeadline = [DateTime]::UtcNow.AddMinutes(3)
    $remainingInstallProcesses = @(Get-TestInstallProcesses)
    while ($remainingInstallProcesses.Count -gt 0 -and [DateTime]::UtcNow -lt $updateDeadline) {
        Start-Sleep -Milliseconds 250
        $remainingInstallProcesses = @(Get-TestInstallProcesses)
    }
    if ($remainingInstallProcesses.Count -gt 0) {
        throw 'Velopack Update.exe or its app hooks remained active after applying the Full package.'
    }
    if ((Get-Content -Raw -LiteralPath (Join-Path $script:installRoot 'current\release-marker.txt')).Trim() -cne 'release-1.0.1') {
        throw 'Velopack update did not replace the installed app with version 2.'
    }
    if ((Get-FileHash -LiteralPath $userSettingMarker -Algorithm SHA256).Hash -cne $profileHash) {
        throw 'Synthetic Electron profile settings changed during update.'
    }
    if ((Get-FileHash -LiteralPath $tlsIdentityPath -Algorithm SHA256).Hash -cne $tlsHash) {
        throw 'TLS identity changed during the Velopack update.'
    }

    $runtimeNode = Join-Path $script:installRoot 'current\resources\runtime\node.exe'
    $reloadedTls = Invoke-HostPersistenceHelper -NodeExecutable $runtimeNode -Mode 'verify-tls'
    if ($reloadedTls.fingerprint -cne $pairing.fingerprint) { throw 'Application did not retain the same TLS identity after update.' }
    $exe = Join-Path $script:installRoot 'OurHome.exe'
    Start-OurHomeHost -Executable $exe
    $updatedContext = Invoke-OurHomeApi -Method GET -Path '/api/local-context'
    if ($updatedContext.context.householdName -cne 'Synthetic household settings' -or $updatedContext.context.timezone -cne 'Pacific/Auckland') {
        throw 'Updated packaged host did not reopen the same household settings.'
    }
    $updatedDevices = @(Invoke-OurHomeApi -Method GET -Path '/api/mobile/devices')
    if (@($updatedDevices | Where-Object { $_.id -ceq $pairing.deviceId -and $_.label -ceq 'Synthetic update test phone' }).Count -ne 1) {
        throw 'Updated packaged host did not preserve the mobile pairing record.'
    }
    Stop-OurHomeHost

    Write-Output "Velopack host integration passed: launched v1 and v2 on 127.0.0.1:$script:apiPort, exercised setup/settings API, verified mobile pairing and TLS identity, and shut both versions down gracefully."
    Write-Output 'SQLite, Electron profile, and TLS data remained outside the portable install root under the isolated temporary LOCALAPPDATA/OURHOME_DATA_DIR/OURHOME_DB.'
}
finally {
    if ($script:hostProcess -or $script:launcherProcess) {
        try { Stop-OurHomeHost }
        catch {
            if ($script:hostProcess) { Stop-OnlyTestInstallProcess -Process $script:hostProcess }
            if ($script:launcherProcess) { Stop-OnlyTestInstallProcess -Process $script:launcherProcess }
        }
    }
    $env:LOCALAPPDATA = $script:originalEnvironment.LOCALAPPDATA
    $env:OURHOME_DATA_DIR = $script:originalEnvironment.OURHOME_DATA_DIR
    $env:OURHOME_LEGACY_TLS_DIR = $script:originalEnvironment.OURHOME_LEGACY_TLS_DIR
    $env:OURHOME_DB = $script:originalEnvironment.OURHOME_DB
    $env:OURHOME_API_PORT = $script:originalEnvironment.OURHOME_API_PORT
    if (Test-Path -LiteralPath $resolvedTestRoot) {
        $remainingProcesses = @(Get-TestInstallProcesses)
        foreach ($remaining in $remainingProcesses) {
            $process = Get-Process -Id $remaining.ProcessId -ErrorAction SilentlyContinue
            if ($process) { Stop-OnlyTestInstallProcess -Process $process }
        }
        $remainingProcesses = @(Get-TestInstallProcesses)
        if ($remainingProcesses.Count -gt 0) {
            $details = @($remainingProcesses | ForEach-Object { "$($_.ProcessId):$($_.ExecutablePath)" }) -join ', '
            throw "Refusing to remove isolated update-test data while a process still uses its install tree. Retained path: $resolvedTestRoot. Processes: $details"
        }
        $resolved = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $resolvedTestRoot).Path)
        if ($resolved -cne $resolvedTestRoot -or -not $resolved.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Refusing to remove update-test data outside the unique TEMP directory.'
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
