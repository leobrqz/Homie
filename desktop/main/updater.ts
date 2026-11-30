import { createRequire } from "node:module";
import type { UpdateInfo, VelopackAsset } from "velopack";
import type { WindowsUpdateSnapshot } from "../../src/features/updates/windows-update-contract.js";
import { getAvailableVersion } from "./update-version.js";

const require = createRequire(import.meta.url);

const CHANNELS = {
  getState: "ourhome:update:get-state",
  check: "ourhome:update:check",
  download: "ourhome:update:download",
  install: "ourhome:update:install",
  state: "ourhome:update:state",
} as const;

const GITHUB_REPOSITORY = "https://github.com/leobrqz/OurHome";
const APP_ID = "ourhome";
const AUTO_CHECK_DELAY_MS = 15_000;

interface ElectronApp {
  getVersion(): string;
  whenReady(): Promise<void>;
  quit(): void;
}

interface MainWindow {
  isDestroyed(): boolean;
  webContents: {
    isDestroyed(): boolean;
    send(channel: string, payload: unknown): void;
  };
}

interface IpcEvent {
  sender: unknown;
}

interface IpcMain {
  handle(channel: string, listener: (event: IpcEvent) => unknown): void;
  removeHandler(channel: string): void;
}

interface UpdateManager {
  checkForUpdatesAsync(): Promise<UpdateInfo | null>;
  downloadUpdateAsync(update: UpdateInfo, progress?: (percent: number) => void): Promise<void>;
  getAppId(): string;
  getCurrentVersion(): string;
  getUpdatePendingRestart(): VelopackAsset | null;
  isPortable(): boolean;
  waitExitThenApplyUpdate(update: VelopackAsset | UpdateInfo, silent?: boolean, restart?: boolean): void;
}

interface VelopackModule {
  GithubSource: new (repository: string, token?: string, includePrereleases?: boolean) => unknown;
  UpdateManager: new (source: unknown) => UpdateManager;
}

function createVelopackManager(): UpdateManager {
  const velopack = require("velopack") as VelopackModule;
  const source = new velopack.GithubSource(GITHUB_REPOSITORY, undefined, false);
  const manager = new velopack.UpdateManager(source);
  if (manager.getAppId().toLocaleLowerCase("en-US") !== APP_ID) {
    throw new Error("O atualizador encontrou uma instalação Velopack de outro aplicativo.");
  }
  if (process.platform !== "win32" || !manager.isPortable()) {
    throw new Error("A atualização automática exige a instalação portátil OurHome para Windows.");
  }
  return manager;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Ocorreu um erro ao atualizar o OurHome.";
}

export function registerUpdateIpc({ app, mainWindow }: { app: ElectronApp; mainWindow: MainWindow }): void {
  const { ipcMain } = require("electron") as { ipcMain: IpcMain };
  let manager: UpdateManager | null = null;
  let updateInfo: UpdateInfo | null = null;
  let downloadInProgress = false;
  let state: WindowsUpdateSnapshot = {
    status: "idle",
    currentVersion: app.getVersion(),
    availableVersion: null,
    progress: null,
    error: null,
  };
  let checkPromise: Promise<WindowsUpdateSnapshot> | null = null;
  let downloadPromise: Promise<WindowsUpdateSnapshot> | null = null;

  const publish = (next: WindowsUpdateSnapshot): WindowsUpdateSnapshot => {
    state = next;
    if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(CHANNELS.state, state);
    }
    return state;
  };

  const getManager = (): UpdateManager => {
    manager ??= createVelopackManager();
    return manager;
  };

  const check = (): Promise<WindowsUpdateSnapshot> => {
    if (checkPromise) return checkPromise;
    checkPromise = (async () => {
      publish({ ...state, status: "checking", progress: null, error: null });
      try {
        const activeManager = getManager();
        const currentVersion = activeManager.getCurrentVersion() || app.getVersion();
        const candidate = await activeManager.checkForUpdatesAsync();
        updateInfo = candidate;
        if (!candidate) {
          return publish({ status: "upToDate", currentVersion, availableVersion: null, progress: null, error: null });
        }
        const availableVersion = getAvailableVersion(candidate);
        if (!availableVersion) throw new Error("A release não informou uma versão reconhecida.");
        return publish({ status: "available", currentVersion, availableVersion, progress: null, error: null });
      } catch (error) {
        updateInfo = null;
        return publish({ ...state, status: "error", progress: null, error: errorMessage(error) });
      } finally {
        checkPromise = null;
      }
    })();
    return checkPromise;
  };

  const download = (): Promise<WindowsUpdateSnapshot> => {
    if (downloadPromise) return downloadPromise;
    if (!updateInfo || state.status !== "available") {
      return Promise.resolve(publish({ ...state, status: "error", error: "Verifique se há uma atualização antes de iniciar o download." }));
    }
    downloadPromise = (async () => {
      downloadInProgress = true;
      const selectedUpdate = updateInfo;
      const selectedVersion = state.availableVersion;
      publish({ ...state, status: "downloading", progress: { percent: 0, transferredBytes: null, totalBytes: null }, error: null });
      try {
        await getManager().downloadUpdateAsync(selectedUpdate, (percent) => {
          if (!downloadInProgress || !Number.isFinite(percent)) return;
          const progressPercent = Math.max(0, Math.min(100, Math.round(percent)));
          publish({ ...state, status: "downloading", progress: { percent: progressPercent, transferredBytes: null, totalBytes: null } });
        });
        updateInfo = selectedUpdate;
        return publish({ ...state, status: "downloaded", availableVersion: selectedVersion, progress: { percent: 100, transferredBytes: null, totalBytes: null }, error: null });
      } catch (error) {
        return publish({ ...state, status: "error", progress: null, error: errorMessage(error) });
      } finally {
        downloadInProgress = false;
        downloadPromise = null;
      }
    })();
    return downloadPromise;
  };

  const ownsWindow = (event: IpcEvent): boolean => event.sender === mainWindow.webContents
    && !mainWindow.isDestroyed()
    && !mainWindow.webContents.isDestroyed();

  const guarded = (handler: () => unknown | Promise<unknown>) => (event: IpcEvent): unknown | Promise<unknown> => {
    if (!ownsWindow(event)) throw new Error("Origem IPC não autorizada.");
    return handler();
  };

  const channelHandlers: [string, (event: IpcEvent) => unknown | Promise<unknown>][] = [
    [CHANNELS.getState, guarded(() => state)],
    [CHANNELS.check, guarded(() => check())],
    [CHANNELS.download, guarded(() => download())],
    [CHANNELS.install, guarded(() => {
      if (state.status !== "downloaded" || !updateInfo) throw new Error("Baixe uma atualização antes de aplicá-la.");
      const activeManager = getManager();
      const pending = activeManager.getUpdatePendingRestart();
      if (!pending) throw new Error("O pacote baixado não está pronto para instalação.");
      publish({ ...state, status: "applying", progress: null, error: null });
      activeManager.waitExitThenApplyUpdate(pending, true, true);
      app.quit();
    })],
  ];

  for (const [channel, handler] of channelHandlers) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }

  void app.whenReady().then(() => {
    const timer = setTimeout(() => { void check(); }, AUTO_CHECK_DELAY_MS);
    timer.unref?.();
  });
}
