[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$PortableZip)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-common.ps1')

function Get-FreeLoopbackPort {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); return [int]$listener.LocalEndpoint.Port }
    finally { $listener.Stop() }
}

function Get-OurHomeTestMutexSuffix {
    return [guid]::NewGuid().ToString('N')
}

function Get-OurHomeUserKey {
    $identity = [Environment]::UserDomainName + '\' + [Environment]::UserName
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))
        return [BitConverter]::ToString($bytes, 0, 8).Replace('-', '')
    }
    finally { $sha.Dispose() }
}

function Get-SmokeHostProcess {
    $expectedPath = [IO.Path]::GetFullPath((Join-Path $script:installRoot 'current\OurHome.exe'))
    $processInfo = Get-CimInstance -ClassName Win32_Process -Filter "Name='OurHome.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ExecutablePath -and [IO.Path]::GetFullPath($_.ExecutablePath) -ieq $expectedPath } |
        Select-Object -First 1
    if (-not $processInfo) { return $null }
    return Get-Process -Id $processInfo.ProcessId -ErrorAction SilentlyContinue
}

function Get-SmokeInstallProcesses {
    if (-not (Test-Path -LiteralPath $script:installRoot)) { return @() }
    $prefix = [IO.Path]::GetFullPath($script:installRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    return @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Where-Object {
        $_.ExecutablePath -and [IO.Path]::GetFullPath($_.ExecutablePath).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
    })
}

function Invoke-OurHomeSmokeApi {
    param([string]$Method, [string]$Path, $Body)
    $request = @{
        Method = $Method
        Uri = "http://127.0.0.1:$script:apiPort$Path"
        TimeoutSec = 5
        UseBasicParsing = $true
    }
    if ($PSBoundParameters.ContainsKey('Body')) {
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 8 -Compress
    }
    return Invoke-RestMethod @request
}

function Invoke-OurHomePersistenceHelper {
    param([Parameter(Mandatory = $true)][string]$Mode)
    $runtimeNode = Join-Path $script:installRoot 'current\resources\runtime\node.exe'
    $appRoot = Join-Path $script:installRoot 'current\resources\app'
    $output = @(& $runtimeNode $script:helperPath $appRoot $Mode $script:tokenPath 2>&1)
    if ($LASTEXITCODE -ne 0) { throw "Persistence helper failed: $($output -join ' ')" }
    $json = @($output | Where-Object { $_ -is [string] -and $_.Trim().StartsWith('{') } | Select-Object -Last 1)
    if ($json.Count -ne 1) { throw 'Persistence helper returned no JSON result.' }
    return $json[0] | ConvertFrom-Json
}

function Assert-SmokeUserPathUnchanged {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    try {
        $path = if ($key) { [string]$key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } else { $null }
        if ($path -cne $script:userPathBefore) { throw 'Windows host smoke changed the user Path registry value.' }
        $current = [IO.Path]::GetFullPath((Join-Path $script:installRoot 'current')).TrimEnd('\')
        if (@($path -split ';' | Where-Object { $_.Trim().TrimEnd('\') -ieq $current }).Count -gt 0) {
            throw 'The disposable smoke current directory was added to the user Path.'
        }
    }
    finally { if ($key) { $key.Dispose() } }
}

function Start-SmokeHost {
    $script:launcherProcess = Start-Process -FilePath $script:launcherPath -WorkingDirectory $script:installRoot -PassThru -WindowStyle Hidden
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    $stubExitObservedAt = $null
    $lastError = 'A API ainda nao respondeu.'
    while ([DateTime]::UtcNow -lt $deadline) {
        $script:hostProcess = Get-SmokeHostProcess
        if ($script:hostProcess) {
            $script:hostProcess.Refresh()
            if ($script:hostProcess.HasExited) { throw "Host de bandeja encerrou antes da readiness (exit $($script:hostProcess.ExitCode))." }
            try {
                $context = Invoke-OurHomeSmokeApi -Method GET -Path '/api/local-context'
                if ($context -and $context.PSObject.Properties.Name -contains 'setupRequired') {
                    $page = Invoke-WebRequest -Uri "http://127.0.0.1:$script:apiPort/" -UseBasicParsing -TimeoutSec 5
                    if ($page.StatusCode -eq 200 -and $page.Content.Contains('<div id="root"></div>')) {
                        Assert-SmokeUserPathUnchanged
                        return
                    }
                }
            }
            catch { $lastError = $_.Exception.Message }
        }
        $script:launcherProcess.Refresh()
        if ($script:launcherProcess.HasExited -and -not $script:hostProcess) {
            if ($null -eq $stubExitObservedAt) { $stubExitObservedAt = [DateTime]::UtcNow }
            elseif ([DateTime]::UtcNow -gt $stubExitObservedAt.AddSeconds(8)) {
                throw "Velopack root stub encerrou sem iniciar current\OurHome.exe (exit $($script:launcherProcess.ExitCode))."
            }
        }
        Start-Sleep -Milliseconds 200
    }
    throw "O host empacotado nao ficou pronto em 127.0.0.1:$script:apiPort ($lastError)."
}

function Stop-SmokeHost {
    if (-not $script:hostProcess) { throw 'The packaged tray host was not tracked for graceful shutdown.' }
    $script:hostProcess.Refresh()
    if ($script:hostProcess.HasExited) { throw "The packaged tray host exited before the requested STOP (exit $($script:hostProcess.ExitCode))." }
    $exitName = "Local\OurHome.Exit.$script:userKey.test.$script:instanceSuffix"
    try { [Threading.EventWaitHandle]::OpenExisting($exitName).Set() }
    catch [Threading.WaitHandleCannotBeOpenedException] { throw 'O host nao criou o canal de parada isolado.' }
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    while ([DateTime]::UtcNow -lt $deadline) {
        $processes = @(Get-SmokeInstallProcesses)
        if ($processes.Count -eq 0) { break }
        Start-Sleep -Milliseconds 150
    }
    $remaining = @(Get-SmokeInstallProcesses)
    if ($remaining.Count -gt 0) { throw 'O host empacotado nao encerrou graciosamente os processos iniciados no teste.' }
    if ($script:hostProcess) {
        $script:hostProcess.Refresh()
        if (-not $script:hostProcess.HasExited) { throw 'O processo current/OurHome.exe permaneceu ativo apos STOP.' }
        $script:hostProcess = $null
    }
    if ($script:launcherProcess) {
        $script:launcherProcess.Refresh()
        if (-not $script:launcherProcess.HasExited -and -not $script:launcherProcess.WaitForExit(5000)) {
            throw 'O stub Velopack permaneceu ativo apos a parada do host.'
        }
        $script:launcherProcess = $null
    }
    $desktopLog = Join-Path $script:dataRoot 'OurHomeData\logs\desktop.log'
    $logText = if (Test-Path -LiteralPath $desktopLog) { Get-Content -LiteralPath $desktopLog -Raw } else { '' }
    if (-not $logText.Contains('Node server acknowledged STOPPED.') -or -not $logText.Contains('Node server exited with code 0.')) {
        throw 'The packaged host exited without a STOPPED acknowledgement and clean Node shutdown.'
    }
    if ($logText.Contains('Node server exited with code -1.')) {
        throw 'The packaged host logged an unverified exit code for a stopped Node process.'
    }
}

$zipPath = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $PortableZip).Path)
Assert-OurHomeWindowsPortableZip -ZipPath $zipPath
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
$testRoot = Join-Path $tempRoot ('ourhome-host-smoke-' + [guid]::NewGuid().ToString('N'))
$resolvedTestRoot = [IO.Path]::GetFullPath($testRoot)
$tempPrefix = $tempRoot + [IO.Path]::DirectorySeparatorChar
if (-not $resolvedTestRoot.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $resolvedTestRoot)) {
    throw 'Refusing to create a Windows host smoke directory outside TEMP or over an existing path.'
}
New-Item -ItemType Directory -Path $resolvedTestRoot | Out-Null

$script:installRoot = Join-Path $resolvedTestRoot 'portable'
$script:dataRoot = Join-Path $resolvedTestRoot 'user-data'
$script:legacyTlsRoot = Join-Path $resolvedTestRoot 'legacy-tls-empty'
$script:databasePath = Join-Path $script:dataRoot 'OurHomeData\ourhome.sqlite'
$script:launcherPath = $null
$script:helperPath = Join-Path $resolvedTestRoot 'persistence-helper.mjs'
$script:tokenPath = Join-Path $resolvedTestRoot 'synthetic-mobile-token.txt'
$script:apiPort = Get-FreeLoopbackPort
$script:instanceSuffix = Get-OurHomeTestMutexSuffix
$script:userKey = Get-OurHomeUserKey
$script:launcherProcess = $null
$script:hostProcess = $null
$script:smokeFailure = $null
$script:shutdownFailure = $null
$originalEnvironment = @{
    OURHOME_API_PORT = $env:OURHOME_API_PORT
    OURHOME_DB = $env:OURHOME_DB
    OURHOME_DATA_DIR = $env:OURHOME_DATA_DIR
    OURHOME_LEGACY_TLS_DIR = $env:OURHOME_LEGACY_TLS_DIR
    OURHOME_TEST_INSTANCE_SUFFIX = $env:OURHOME_TEST_INSTANCE_SUFFIX
    OURHOME_NO_BROWSER = $env:OURHOME_NO_BROWSER
    OURHOME_NO_TRAY_ICON = $env:OURHOME_NO_TRAY_ICON
    OURHOME_API_URL = $env:OURHOME_API_URL
    LOCALAPPDATA = $env:LOCALAPPDATA
    PATH = $env:PATH
}

try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $helperSource = @'
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const app = resolve(process.argv[2]);
const mode = process.argv[3];
const tokenPath = process.argv[4];
const address = "192.168.253.254";
const load = (path) => import(pathToFileURL(path).href);
const { loadOrCreateCertificate } = await load(join(app, "dist/server/mobile/lan-server.js"));
const { MobileAccess } = await load(join(app, "dist/server/mobile/mobile-access.js"));
const { openDatabase } = await load(join(app, "dist/server/core/db.js"));
const identity = await loadOrCreateCertificate(address);
const db = openDatabase(process.env.OURHOME_DB);
try {
  const access = new MobileAccess(db);
  if (mode === "create") {
    const pairing = access.createPairingCode();
    const accepted = access.exchangePairingCode(pairing.code, "Synthetic smoke phone");
    if (!accepted) throw new Error("Synthetic pairing exchange failed.");
    await writeFile(tokenPath, accepted.token, { encoding: "utf8", mode: 0o600 });
    console.log(JSON.stringify({ deviceId: accepted.deviceId, fingerprint: identity.fingerprint }));
  } else {
    const token = await readFile(tokenPath, "utf8");
    const devices = access.listDevices();
    console.log(JSON.stringify({
      fingerprint: identity.fingerprint,
      deviceExists: devices.some((device) => device.label === "Synthetic smoke phone"),
      tokenAuthorized: access.isAuthorized(token),
    }));
  }
} finally { db.close(); }
'@
    [IO.File]::WriteAllText($script:helperPath, $helperSource, [Text.UTF8Encoding]::new($false))
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $script:installRoot)
    $script:launcherPath = @('Homie.exe', 'OurHome.exe') |
        ForEach-Object { Join-Path $script:installRoot $_ } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
    if (-not $script:launcherPath) { throw 'Portable ZIP has no recognized Homie/legacy root launcher.' }
    New-Item -ItemType Directory -Path $script:dataRoot,$script:legacyTlsRoot -Force | Out-Null
    if (@(Get-ChildItem -LiteralPath $script:legacyTlsRoot -Force).Count -ne 0) { throw 'The isolated legacy TLS directory must be empty.' }
    $env:OURHOME_API_PORT = [string]$script:apiPort
    $env:OURHOME_DB = $script:databasePath
    $env:OURHOME_DATA_DIR = Join-Path $script:dataRoot 'OurHomeData'
    $env:OURHOME_LEGACY_TLS_DIR = $script:legacyTlsRoot
    $env:OURHOME_TEST_INSTANCE_SUFFIX = $script:instanceSuffix
    $env:OURHOME_NO_BROWSER = '1'
    $env:OURHOME_NO_TRAY_ICON = '1'
    $userEnvironmentKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    try { $script:userPathBefore = if ($userEnvironmentKey) { [string]$userEnvironmentKey.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } else { $null } }
    finally { if ($userEnvironmentKey) { $userEnvironmentKey.Dispose() } }

    Start-SmokeHost
    $initial = Invoke-OurHomeSmokeApi -Method GET -Path '/api/local-context'
    if (-not $initial.setupRequired) { throw 'The isolated smoke database unexpectedly has household data.' }
    $created = Invoke-OurHomeSmokeApi -Method POST -Path '/api/setup' -Body @{
        householdName = 'Synthetic native host smoke'
        memberName = 'Smoke user'
        timezone = 'UTC'
    }
    if ($created.context.householdName -cne 'Synthetic native host smoke') { throw 'The packaged API did not save the synthetic household.' }
    Stop-SmokeHost

    $persistedBeforeRestart = Invoke-OurHomePersistenceHelper -Mode 'create'

    Start-SmokeHost
    $persisted = Invoke-OurHomeSmokeApi -Method GET -Path '/api/local-context'
    if ($persisted.context.householdName -cne 'Synthetic native host smoke') { throw 'The packaged host did not preserve its isolated SQLite data after restart.' }
    $script:memberId = $persisted.context.memberId
    $devices = @(Invoke-OurHomeSmokeApi -Method GET -Path '/api/mobile/devices')
    $matchingDevices = @($devices | Where-Object { $_.id -ceq $persistedBeforeRestart.deviceId -and $_.label -ceq 'Synthetic smoke phone' })
    if ($matchingDevices.Count -ne 1) {
        $foundDevices = @($devices | ForEach-Object { "$($_.id):$($_.label)" }) -join ', '
        throw "The packaged host did not preserve its synthetic paired mobile device (expected $($persistedBeforeRestart.deviceId); found $foundDevices)."
    }

    $currentRoot = Join-Path $script:installRoot 'current'
    $env:PATH = $currentRoot + ';' + $env:PATH
    $env:LOCALAPPDATA = $script:dataRoot
    $env:OURHOME_API_URL = ''
    $cliStatus = & cmd.exe /d /c 'homie status --json' 2>&1
    $cliStatusExit = $LASTEXITCODE
    if ($cliStatusExit -ne 0) { throw "Packaged homie did not discover the running host (exit $cliStatusExit): $($cliStatus -join ' ')" }
    $cliStatusValue = ($cliStatus -join [Environment]::NewLine) | ConvertFrom-Json
    if (-not $cliStatusValue.connected -or $cliStatusValue.url -cne "http://127.0.0.1:$script:apiPort") { throw 'Packaged homie discovered an unexpected host or reported disconnected.' }

    $cliAuth = & cmd.exe /d /c "homie auth --member-id $script:memberId --json" 2>&1
    $cliAuthExit = $LASTEXITCODE
    if ($cliAuthExit -ne 0 -or (($cliAuth -join ' ') -notmatch 'authenticated.*true')) { throw "Packaged homie could not select the active resident (exit $cliAuthExit): $($cliAuth -join ' ')" }

    $cliDescription = 'CLI package smoke (2 caixas)'
    $cliPayload = @{ description = $cliDescription; quantity = '2' } | ConvertTo-Json -Compress
    $cliPayloadBase64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cliPayload))
    $cliWriteCommand = "homie compras shopping.create --data-base64 $cliPayloadBase64 --idempotency-key homie-package-smoke-001 --json"
    $cliFirst = & cmd.exe /d /c $cliWriteCommand 2>&1
    $cliFirstExit = $LASTEXITCODE
    $cliReplay = & cmd.exe /d /c $cliWriteCommand 2>&1
    $cliReplayExit = $LASTEXITCODE
    if ($cliFirstExit -ne 0 -or $cliReplayExit -ne 0) { throw "Packaged homie write/replay failed (exits $cliFirstExit/$cliReplayExit): $($cliFirst -join ' ') $($cliReplay -join ' ')" }
    $cliFirstValue = ($cliFirst -join [Environment]::NewLine) | ConvertFrom-Json
    $cliReplayValue = ($cliReplay -join [Environment]::NewLine) | ConvertFrom-Json
    $cliPantry = Invoke-RestMethod -Uri "http://127.0.0.1:$script:apiPort/api/pantry" -Headers @{ 'X-OurHome-Member-Id' = $script:memberId }
    $cliRows = @($cliPantry.shopping | Where-Object { $_.description -ceq $cliDescription })
    if ($cliFirstValue.replayed -or -not $cliReplayValue.replayed -or $cliRows.Count -ne 1 -or $cliRows[0].quantity -cne '2') {
        throw 'Packaged homie did not persist one authenticated purchase row or replay the same record.'
    }
    Stop-SmokeHost
    $persistedAfterRestart = Invoke-OurHomePersistenceHelper -Mode 'verify'
    if ($persistedAfterRestart.fingerprint -cne $persistedBeforeRestart.fingerprint -or -not $persistedAfterRestart.deviceExists -or -not $persistedAfterRestart.tokenAuthorized) {
        throw 'Synthetic mobile pairing or TLS identity did not persist across a packaged host restart.'
    }
    Write-Output "Packaged Windows host and homie CLI smoke passed on loopback port $script:apiPort; auth, Base64 write/replay and SQLite persistence were verified."
}
catch {
    $script:smokeFailure = $_
}
finally {
    foreach ($name in $originalEnvironment.Keys) {
        $value = $originalEnvironment[$name]
        if ($null -eq $value) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
        else { Set-Item -LiteralPath "Env:$name" -Value $value }
    }
    if ($script:hostProcess) {
        try {
            $script:hostProcess.Refresh()
            if (-not $script:hostProcess.HasExited) { Stop-SmokeHost }
        }
        catch { $script:shutdownFailure = $_ }
    }
    $remaining = @(Get-SmokeInstallProcesses)
    if ($remaining.Count -gt 0) {
        Write-Warning "Keeping isolated smoke data because in-tree processes remain: $resolvedTestRoot"
        $failureText = if ($script:smokeFailure) { $script:smokeFailure.Exception.Message } else { 'No application failure was recorded.' }
        $shutdownText = if ($script:shutdownFailure) { $script:shutdownFailure.Exception.Message } else { 'Graceful cleanup did not stop all processes.' }
        throw "Windows host smoke failed: $failureText. Cleanup refused while processes remain ($shutdownText): $resolvedTestRoot"
    }
    $resolved = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $resolvedTestRoot).Path)
    if ($resolved -cne $resolvedTestRoot -or -not $resolved.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Refusing to remove an unvalidated Windows host smoke path.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
if ($script:smokeFailure) { throw $script:smokeFailure }
