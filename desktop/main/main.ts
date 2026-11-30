import { appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import { registerUpdateIpc } from "./updater.js";
import { createSidecarEnvironment, DESKTOP_API_HOST, DESKTOP_API_PORT, getDesktopApiPort, ServerSupervisor } from "./server-supervisor.js";

const require = createRequire(import.meta.url);
const { VelopackApp } = require("velopack") as { VelopackApp: { build(): { setAutoApplyOnStartup(value: boolean): { run(): void } } } };
VelopackApp.build().setAutoApplyOnStartup(false).run();

const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
const dataDirectory = join(localAppData, "OurHomeData");
const legacyTlsDirectory = join(localAppData, "OurHome", "tls");
const profileDirectory = join(dataDirectory, "profile");
const logDirectory = join(dataDirectory, "logs");
const logPath = join(logDirectory, "desktop.log");
mkdirSync(logDirectory, { recursive: true });
app.setName("OurHome");
app.setPath("userData", profileDirectory);

const hasSingleInstanceLock = app.requestSingleInstanceLock({ action: "focus" });
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;
  let server: ServerSupervisor | null = null;
  let apiPort = DESKTOP_API_PORT;
  let quitInProgress = false;
  let focusRequested = false;

  app.on("second-instance", () => {
    if (!mainWindow) {
      focusRequested = true;
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    try {
      const dbOverride = process.env.OURHOME_DB;
      const databasePath = dbOverride
        ? dbOverride === ":memory:" || isAbsolute(dbOverride) ? dbOverride : resolve(process.cwd(), dbOverride)
        : join(dataDirectory, "ourhome.sqlite");
      const appRoot = app.getAppPath();
      const nodeExecutable = app.isPackaged
        ? join(process.resourcesPath, "runtime", "node.exe")
        : process.env.OURHOME_NODE || "node";
      apiPort = getDesktopApiPort(process.env.OURHOME_API_PORT);
      server = new ServerSupervisor({
        nodeExecutable,
        entry: join(appRoot, "dist", "server", "main.js"),
        cwd: appRoot,
        env: createSidecarEnvironment(process.env, databasePath, dataDirectory, legacyTlsDirectory, apiPort),
        log: writeLog,
        startupTimeoutMs: 90_000,
        port: apiPort,
      });
      await server.start();
      createMainWindow();
    } catch (error) {
      writeLog("stderr", error instanceof Error ? error.stack ?? error.message : String(error));
      dialog.showErrorBox(
        "Não foi possível iniciar o OurHome",
        `${error instanceof Error ? error.message : "Ocorreu um erro inesperado."}\n\nRegistro de diagnóstico: ${logPath}`,
      );
      app.quit();
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && server) createMainWindow();
  });

  app.on("before-quit", (event) => {
    event.preventDefault();
    if (quitInProgress) return;
    quitInProgress = true;
    void (server?.stop() ?? Promise.resolve()).catch((error: unknown) => {
      writeLog("stderr", `Graceful shutdown failed: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => app.exit(0));
  });

  app.on("window-all-closed", () => app.quit());

  function createMainWindow(): void {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
      return;
    }
    mainWindow = new BrowserWindow({
      width: 1360,
      height: 900,
      minWidth: 940,
      minHeight: 640,
      backgroundColor: "#f5f4ef",
      show: false,
      webPreferences: {
        preload: join(app.getAppPath(), "desktop", "main", "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    mainWindow.webContents.on("will-navigate", (event, url) => {
      if (url !== `http://${DESKTOP_API_HOST}:${apiPort}/` &&
        !url.startsWith(`http://${DESKTOP_API_HOST}:${apiPort}/`)) event.preventDefault();
    });
    mainWindow.once("ready-to-show", () => {
      mainWindow?.show();
      if (focusRequested) {
        focusRequested = false;
        mainWindow?.focus();
      }
    });
    mainWindow.on("closed", () => { mainWindow = null; });
    registerUpdateIpc({ app, mainWindow });
    void mainWindow.loadURL(`http://${DESKTOP_API_HOST}:${apiPort}/`).catch((error: unknown) => {
      writeLog("stderr", `UI load failed: ${error instanceof Error ? error.message : String(error)}`);
      dialog.showErrorBox("A interface do OurHome não abriu", `Verifique o registro local: ${logPath}`);
      app.quit();
    });
  }

  function writeLog(stream: "stdout" | "stderr", text: string): void {
    const safeStream = stream === "stderr" ? "ERROR" : "INFO";
    const lines = text.split(/\r?\n/).filter(Boolean).map((line) =>
      `${new Date().toISOString()} ${safeStream} ${line.replace(/(?:Bearer\s+)[A-Za-z0-9._~-]+/gi, "Bearer [redacted]")}`,
    );
    if (!lines.length) return;
    try {
      appendFileSync(logPath, `${lines.join("\n")}\n`, { encoding: "utf8" });
    } catch {
      // A diagnostic log must not prevent the local application from starting.
    }
  }
}
