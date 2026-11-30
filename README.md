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
  <a href="#android">Android</a> &nbsp;·&nbsp;
  <a href="#build-and-develop">Build</a> &nbsp;·&nbsp;
  <a href="#repository">Repository</a>
</p>

---

## Features

- **See what needs attention.** The home page brings together shortages, low stock, pending shopping, open tasks and bills due soon.
- **Manage supplies and shopping.** Track stock movements, record shortages, keep a shared shopping list and register full or partial purchases.
- **Plan household work.** Create chores, service requests and recurring routines, then review tasks and completed activities together.
- **Track bills and payments.** Manage recurring and one-off expenses, record partial payments and reconcile card purchases with statements.
- **Review the household record.** Filter history, save views, explore reports and export lists or reports as CSV.
- **Keep the setup flexible.** Maintain residents, categories, units, stores and payment options, and add custom fields as the household needs them.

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

## Android

Download the latest [OurHome Android APK from GitHub Releases](https://github.com/leobrqz/OurHome/releases/latest) and install it on the phone.

Pair your phone with the household from the web app.

1. Keep the computer and its OurHome server running. They must have a private network route through local Wi-Fi/Ethernet or Tailscale.
2. On the computer, open **Configurações > Acesso pelo celular**, select the computer's private address and activate access. On the same RFC1918 local network, the Android app can discover the active listener over UDP broadcast (port `3033`). Discovery only shows the computer hostname and IPv4 address; it does not pair or connect automatically.
3. Select the computer and scan its pairing QR from the Android app. The QR is single-use and expires after two minutes. Discovery does not cross Tailscale; when connecting across networks, use the Tailscale address in the QR.

The Android app reads and saves household data over a live connection to the computer.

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

The APK is written to `dist/ourhome-universal.apk`. See [`docs/releasing.md`](docs/releasing.md) for signed release builds and verification.

## Repository

| Path | Purpose |
| --- | --- |
| `src/` | React web interface and household workflows |
| `server/` | Local Fastify API, SQLite persistence and migrations |
| `shared/` | Shared domain types and validation schemas |
| `android/` | Capacitor Android application |
| `scripts/` | Android build and release scripts |
| [`spec.md`](spec.md) | Current product specification |
| [`docs/releasing.md`](docs/releasing.md) | Android release and verification procedure |

## Data and privacy

Household data stays in the local SQLite database. The desktop API listens on `127.0.0.1` by default. Anyone who can reach the web interface can use it. Android access starts disabled and uses HTTPS pairing on the private address selected in **Configurações**.
