<h1 align="center">OurHome</h1>

<p align="center">A local-first household app for tracking supplies, shopping, tasks, bills and shared expenses.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&amp;logoColor=white" alt="Node.js 24 or later">
  <img src="https://img.shields.io/badge/Web-local%20app-2f6f5e" alt="Local web app">
  <a href="https://github.com/leobrqz/OurHome/releases/latest"><img src="https://img.shields.io/badge/Android-universal%20APK-3ddc84?logo=android&amp;logoColor=white" alt="Android universal APK"></a>
</p>

<p align="center">
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#get-started">Get started</a> &nbsp;·&nbsp;
  <a href="#windows">Windows</a> &nbsp;·&nbsp;
  <a href="#android">Android</a> &nbsp;·&nbsp;
  <a href="#homie-cli">Homie CLI</a> &nbsp;·&nbsp;
  <a href="#build-and-develop">Build</a> &nbsp;·&nbsp;
  <a href="#repository">Repository</a>
</p>

---

## Features

- **See what needs attention.** The home page brings together shortages, low stock, pending shopping, open tasks and bills due soon.
- **Manage supplies and shopping.** Track stock movements, record shortages, keep a shared shopping list and register full or partial purchases.
- **Plan household work.** Create chores, service requests and recurring routines, then review deadlines in the monthly calendar and completed work in the activity list.
- **Track bills and payments.** Manage recurring and one-off expenses, record partial payments and reconcile card purchases with statements.
- **Review the household record.** Open ready-made reports, filter history, save custom views and export lists or reports as CSV.
- **Ask the home assistant.** Use the local Codex chat from the browser or a paired Android phone when its Windows runtime is available.
- **Keep the setup flexible.** Start with editable categories, tags, units, stock locations and payment options. Maintain residents, stores and custom fields as the household needs them.

## Get started

### Run from source

Install [Node.js 24 or later](https://nodejs.org/) to run OurHome from source.

```sh
git clone https://github.com/leobrqz/OurHome.git
cd OurHome
npm ci
npm run dev
```

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/). The development command starts the web interface and local API. The interface is in Brazilian Portuguese. On first launch, enter a household name and the first resident's name. Add other residents in **Configurações** and use the resident selector to attribute actions.

By default, the SQLite database is created as `ourhome.sqlite` in the working directory. Set `OURHOME_DB` to choose another database path.

### Use the web app

Start from **Visão geral** to review the household's open items. Use the navigation to manage **Estoque**, **Faltas**, **Compras**, **Tarefas**, **Contas**, **Agenda e avisos**, **Histórico**, **Relatórios** and **Configurações**. The quick add on the home page also lets you put a free-form item on the shopping list before adding catalog details.

## Windows desktop

Download `OurHome-Windows-x64.zip` and `SHA256SUMS.txt` from the same [latest stable release](https://github.com/leobrqz/OurHome/releases/latest). In PowerShell, verify the ZIP against the checksum file before extracting it:

```powershell
$line = Get-Content .\SHA256SUMS.txt | Where-Object { $_ -match '  OurHome-Windows-x64\.zip$' }
$expected = ($line -split '\s+')[0]
$actual = (Get-FileHash .\OurHome-Windows-x64.zip -Algorithm SHA256).Hash.ToLowerInvariant()
if (-not $expected -or $actual -ne $expected.ToLowerInvariant()) { throw 'The OurHome ZIP checksum does not match.' }
```

Extract the complete ZIP, preserving its folders, into a location writable by your Windows user. Start the root `ourhome.exe` Velopack launcher; Windows resolves executable names without case sensitivity, and the archive contains one root launcher. Keep the `.portable` marker, launcher, `Update.exe` and `current/` together. The ZIP does not initially contain `packages/`; Velopack creates and uses that directory as needed to stage downloaded update packages. The tray host includes the local API, UI and Node runtime; it opens the UI in your default browser and does not embed Chromium or require Node.js to be installed separately. The native launcher runs Velopack package hooks with automatic apply disabled; the UI controls explicit checks, downloads and restart.

The app checks for a stable update shortly after launch. In Configuracoes > Atualizacoes, you can check manually, confirm the download, and confirm restart to apply it. The tray host coordinates a graceful Node shutdown before Velopack applies and restarts the portable app. Keep the extracted app folder in place and writable while updating. The updater uses the fixed Velopack PackageId `ourhome` and channel `win-x64`.

Windows desktop data is stored outside the extracted package at `%LOCALAPPDATA%\OurHomeData\ourhome.sqlite`; TLS identity and diagnostic logs are also kept under `%LOCALAPPDATA%\OurHomeData`. Updating or replacing the app ZIP does not replace this database. The desktop launcher honors `OURHOME_DB` as an explicit database file path while keeping TLS and logs in `OurHomeData`. Prefer an absolute path when selecting an existing database.

When the current TLS directory has no identity for a selected address, the server checks the previous location `%LOCALAPPDATA%\OurHome\tls`. It copies a legacy identity only after validating that the private key matches its certificate, the certificate contains the selected IP address, and the current time is within its `notBefore`/`notAfter` validity period. The copy is written atomically to `%LOCALAPPDATA%\OurHomeData\tls`; the legacy file is left in place. If the legacy identity is invalid or expired, a new certificate is generated using the normal repair flow; because that changes the fingerprint, Android devices must be paired again.

To reuse a database from an existing OurHome setup, choose **Sair** from the tray menu and keep a backup of the SQLite file before the new app starts migrations. You can leave the database where it is and launch the portable app with that file selected:

```powershell
$env:OURHOME_DB = 'D:\OurHome\ourhome.sqlite'
& 'D:\Apps\OurHome\OurHome.exe'
```

Do not overwrite an existing `%LOCALAPPDATA%\OurHomeData\ourhome.sqlite` with a second database. If you want the existing database at the default path instead, back up both files, confirm the app is closed, and copy only when the destination does not already exist. Keep any remaining SQLite `-wal` and `-shm` sidecars with their database during a closed-app copy. Allow the app to apply its versioned migrations, then verify the household before removing the backup. Do not run two OurHome servers against the same database simultaneously.

## Android

Download the latest [OurHome Android APK from GitHub Releases](https://github.com/leobrqz/OurHome/releases/latest) and install it on the phone.

Pair your phone with the household from the web app.

1. Keep the computer and its OurHome server running. They must have a private network route through local Wi-Fi/Ethernet or Tailscale.
2. On the computer, open **Configurações > Acesso pelo celular**, select the computer's private address and activate access. On the same RFC1918 local network, the Android app can discover the active listener over UDP broadcast (port `3033`). Discovery only shows the computer hostname and IPv4 address; it does not pair or connect automatically.
3. Select the computer and scan its pairing QR from the Android app. The QR is single-use and expires after two minutes. Discovery does not cross Tailscale; when connecting across networks, use the Tailscale address in the QR.

The Android app reads and saves household data over a live connection to the computer.

## Homie CLI

The Windows portable ZIP includes `current\homie.cmd`. When `ourhome.exe` starts, it registers the package's `current` directory in the user Path automatically, without administrator access. The change preserves existing entries, is idempotent across restarts and updates, and is broadcast to Windows for new processes. If persistence fails, the desktop log under `%LOCALAPPDATA%\OurHomeData\logs\desktop.log` records the diagnostic; the API still starts. For a temporary PowerShell session, from the extracted package root:

```powershell
$env:Path += ";$PWD\current"
homie --help
homie status
homie auth
```

Paths with spaces are supported. `homie --help`, `homie help compras` and `homie help cadastros` work while OurHome is closed; `homie status --json` reports connection state. Choose an active resident with `homie auth --member-id <id>`. Writes require the same `--idempotency-key` when retrying an uncertain result:

```powershell
$leite = '{"description":"Leite (2 caixas)","quantity":"2"}'
$leiteBase64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($leite))
homie compras shopping.create --data-base64 $leiteBase64 --idempotency-key leite-2026-12-02 --json

$tomate = '{"description":"Tomate","occurredOn":"2026-12-02"}'
$tomateBase64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($tomate))
homie faltas create --data-base64 $tomateBase64 --idempotency-key tomate-2026-12-02
```

CLI exit codes are `0` for success/help, `2` for usage/schema errors, `3` for an offline host, `4` for resident/authorization errors, `5` for domain conflicts and `6` for host failures. Use idempotency keys of 8–100 characters. The CLI stores only the selected resident ID; it reuses the local OurHome process and does not store a password or token.

## Build and develop

Build and start the production app from the repository root.

```sh
npm run build
npm start
```

The production server serves the web app at [http://127.0.0.1:3031/](http://127.0.0.1:3031/). It binds to loopback by default. The development server uses port `5173` for the web interface and `3031` for the API.

Install Java and the Android SDK before building a debug APK.

```sh
npm run android:apk
```

The APK is written to `dist/ourhome-universal.apk`. See [`docs/releasing.md`](docs/releasing.md) for integrated Android and Windows release builds and verification.

## Repository

| Path | Purpose |
| --- | --- |
| `src/` | React web interface and household workflows |
| `server/` | Local Fastify API, SQLite persistence and migrations |
| `shared/` | Shared domain types and validation schemas |
| `android/` | Capacitor Android application |
| `scripts/` | Android/Windows builds and integrated release tooling |
| [`spec.md`](spec.md) | Current product specification |
| [`docs/releasing.md`](docs/releasing.md) | Integrated Android and Windows release procedure |

## Data and privacy

Household data stays in a local SQLite database. The Windows desktop host stores it at `%LOCALAPPDATA%\OurHomeData\ourhome.sqlite` by default and honors `OURHOME_DB` when an explicit database path is set. The desktop API listens on `127.0.0.1` by default. Android uses the paired HTTPS listener on the selected private address; no cloud account or resident login is required.
