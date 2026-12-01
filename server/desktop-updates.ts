import { createRequire } from "node:module";
import { join } from "node:path";
import type { UpdateInfo, VelopackAsset } from "velopack";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WindowsUpdateSnapshot } from "../src/features/updates/windows-update-contract.js";
import { ApiError } from "./core/errors.js";

const REPOSITORY = "https://github.com/leobrqz/OurHome";
const APP_ID = "ourhome";
const require = createRequire(import.meta.url);

type VelopackLocator = {
  RootAppDir: string;
  UpdateExePath: string;
  PackagesDir: string;
  ManifestPath: string;
  CurrentBinaryDir: string;
  IsPortable: boolean;
};

export interface DesktopUpdateController {
  getState(): WindowsUpdateSnapshot;
  check(): Promise<WindowsUpdateSnapshot>;
  download(): Promise<WindowsUpdateSnapshot>;
  requestApply(): WindowsUpdateSnapshot;
  notifyApplyRequested(): void;
  applyAfterLauncherExit(): void;
}

export function createDesktopUpdateController(
  sendFrame: (frame: string) => void,
): DesktopUpdateController {
  const locator = readLocator();
  const velopack = requireVelopack();
  const manager = new velopack.UpdateManager(
    new velopack.GithubSource(REPOSITORY, undefined, false),
    undefined,
    locator,
  );
  if (manager.getAppId().toLowerCase() !== APP_ID || !manager.isPortable()) {
    throw new Error("O atualizador requer o pacote portátil OurHome para Windows.");
  }

  let update: UpdateInfo | null = null;
  let pending: VelopackAsset | null = null;
  let checkPromise: Promise<WindowsUpdateSnapshot> | null = null;
  let downloadPromise: Promise<WindowsUpdateSnapshot> | null = null;
  let state: WindowsUpdateSnapshot = {
    status: "idle",
    currentVersion: manager.getCurrentVersion(),
    availableVersion: null,
    progress: null,
    error: null,
  };

  const publish = (next: WindowsUpdateSnapshot) => (state = next);
  const check = (): Promise<WindowsUpdateSnapshot> => {
    if (checkPromise) return checkPromise;
    checkPromise = (async () => {
      publish({ ...state, status: "checking", progress: null, error: null });
      try {
        update = await manager.checkForUpdatesAsync();
        if (!update) {
          return publish({
            status: "upToDate",
            currentVersion: manager.getCurrentVersion(),
            availableVersion: null,
            progress: null,
            error: null,
          });
        }
        const version = update.TargetFullRelease?.Version;
        if (typeof version !== "string" || !version.trim()) {
          throw new Error("A release não informou uma versão reconhecida.");
        }
        return publish({
          status: "available",
          currentVersion: manager.getCurrentVersion(),
          availableVersion: version.trim(),
          progress: null,
          error: null,
        });
      } catch (error) {
        update = null;
        return publish({ ...state, status: "error", progress: null, error: messageOf(error) });
      } finally {
        checkPromise = null;
      }
    })();
    return checkPromise;
  };

  return {
    getState: () => state,
    check,
    download() {
      if (downloadPromise) return downloadPromise;
      if (!update || state.status !== "available") {
        return Promise.resolve(publish({
          ...state,
          status: "error",
          error: "Verifique se há uma atualização antes de iniciar o download.",
        }));
      }
      const selected = update;
      downloadPromise = (async () => {
        publish({
          ...state,
          status: "downloading",
          progress: { percent: 0, transferredBytes: null, totalBytes: null },
          error: null,
        });
        try {
          await manager.downloadUpdateAsync(selected, (percent) => {
            if (!Number.isFinite(percent)) return;
            publish({
              ...state,
              status: "downloading",
              progress: { percent: Math.max(0, Math.min(100, Math.round(percent))), transferredBytes: null, totalBytes: null },
            });
          });
          pending = manager.getUpdatePendingRestart();
          if (!pending) throw new Error("O pacote baixado não está pronto para aplicação.");
          return publish({
            ...state,
            status: "downloaded",
            progress: { percent: 100, transferredBytes: null, totalBytes: null },
            error: null,
          });
        } catch (error) {
          pending = null;
          return publish({ ...state, status: "error", progress: null, error: messageOf(error) });
        } finally {
          downloadPromise = null;
        }
      })();
      return downloadPromise;
    },
    requestApply() {
      if (state.status !== "downloaded" || !pending) {
        throw new ApiError(409, "update_not_ready", "Baixe uma atualização antes de aplicá-la.");
      }
      publish({ ...state, status: "applying", progress: null, error: null });
      return state;
    },
    notifyApplyRequested() {
      sendFrame("APPLY");
    },
    applyAfterLauncherExit() {
      if (state.status !== "applying" || !pending) return;
      manager.waitExitThenApplyUpdate(pending, true, true);
    },
  };
}

export function registerDesktopUpdateRoutes(
  app: FastifyInstance,
  controller: DesktopUpdateController,
  expectedHost: string,
): void {
  const guard = async (request: FastifyRequest) => {
    const origin = request.headers.origin;
    const remote = request.ip.replace(/^::ffff:/i, "");
    const forwarded = Object.keys(request.headers).some((name) =>
      name.toLowerCase() === "forwarded" || name.toLowerCase().startsWith("x-forwarded-"),
    );
    if (
      request.headers.host !== expectedHost ||
      origin !== `http://${expectedHost}` ||
      request.headers["x-ourhome-desktop-action"] !== "1" ||
      !["127.0.0.1", "::1"].includes(remote) ||
      forwarded
    ) {
      throw new ApiError(403, "desktop_origin_denied", "Origem local do atualizador não autorizada.");
    }
  };

  app.post("/api/desktop/update/state", { preHandler: guard }, async () => controller.getState());
  app.post("/api/desktop/update/check", { preHandler: guard }, async () => controller.check());
  app.post("/api/desktop/update/download", { preHandler: guard }, async () => controller.download());
  app.post("/api/desktop/update/apply", { preHandler: guard }, async (_request, reply) => {
    const result = controller.requestApply();
    reply.raw.once("finish", () => setImmediate(() => controller.notifyApplyRequested()));
    return result;
  });
}

type VelopackModule = {
  GithubSource: new (repository: string, token?: string, prerelease?: boolean) => unknown;
  UpdateManager: new (source: unknown, options: undefined, locator: VelopackLocator) => {
    getAppId(): string;
    getCurrentVersion(): string;
    isPortable(): boolean;
    checkForUpdatesAsync(): Promise<UpdateInfo | null>;
    downloadUpdateAsync(update: UpdateInfo, progress: (percent: number) => void): Promise<void>;
    getUpdatePendingRestart(): VelopackAsset | null;
    waitExitThenApplyUpdate(update: VelopackAsset, silent: boolean, restart: boolean): void;
  };
};

function requireVelopack(): VelopackModule {
  // Velopack is intentionally loaded only for a launcher-managed Windows host.
  return require("velopack") as VelopackModule;
}

function readLocator(): VelopackLocator {
  const root = process.env.OURHOME_VELOPACK_ROOT;
  const current = process.env.OURHOME_VELOPACK_CURRENT;
  const updateExe = process.env.OURHOME_VELOPACK_UPDATE_EXE;
  if (!root || !current || !updateExe) throw new Error("O launcher não informou os caminhos do pacote Velopack.");
  return {
    RootAppDir: root,
    UpdateExePath: updateExe,
    PackagesDir: join(root, "packages"),
    ManifestPath: join(current, "sq.version"),
    CurrentBinaryDir: current,
    IsPortable: true,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Ocorreu um erro ao atualizar o OurHome.";
}

