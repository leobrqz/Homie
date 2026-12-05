# Homie

A local-first household organizer for shared homes. Homie stores household records on your Windows PC. You can access them from your browser or a paired Android phone.

[Project website](https://homie.sourceforge.io/) · [Latest release](https://github.com/leobrqz/Homie/releases/latest)

## Features

- Track pantry stock, record shortages, and share a shopping list.
- Plan chores and recurring tasks, and see upcoming deadlines on the household calendar.
- Record bills and payments, filter the household activity history, and export reports to CSV.

## Get started

### Windows desktop

Extract the full ZIP to a writable folder and run `Homie.exe`. Homie opens in your browser, where you can create a household and add its first resident. [Download for Windows x64](https://github.com/leobrqz/Homie/releases/latest/download/Homie-Windows-x64.zip).

### Android

1. Install the APK and keep Homie running on the PC. Your phone needs a connection to the PC over your local network or Tailscale. [Download the Android APK](https://github.com/leobrqz/Homie/releases/latest/download/homie-universal.apk).
2. On the PC, open **Settings → Mobile access** (*Configurações → Acesso pelo celular*). Enable access on a private address and generate a pairing QR code.
3. Scan the QR code in Homie on Android.

## CLI and assistant

The Windows package includes the `homie` CLI. Open a new terminal after starting Homie and run `homie --help`. The optional assistant uses your signed-in Codex on the Windows host. [CLI, MCP, and assistant reference](instructions.md#chat-mcp-e-homie).

## Development

Use Node.js 24 or later.

```sh
git clone https://github.com/leobrqz/Homie.git
cd Homie
npm ci
npm run dev
```

Open the [development app](http://127.0.0.1:5173/).

[Product specification](spec.md) · [Windows and Android builds](docs/releasing.md) · [Website build](web/README.md)
