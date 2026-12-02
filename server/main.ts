import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import { openDatabase } from "./core/db.js";
import { buildApp } from "./app.js";
import { MobileAccess } from "./mobile/mobile-access.js";
import { LanServerController } from "./mobile/lan-server.js";
import { createDesktopUpdateController, type DesktopUpdateController } from "./desktop-updates.js";
import { ensureAiChatRoot } from "./ai/workspace.js";
import { createCodexChatRuntime } from "./ai/codex-runtime.js";
import {
  coordinateDesktopApply,
  DesktopControlDecoder,
  DESKTOP_CONTROL_PREFIX,
  writeDesktopControlFrame,
} from "./desktop-control.js";

export type ServerOptions = {
  databasePath?: string;
  host?: string;
  port?: number;
  publicRoot?: string;
  desktopUpdates?: DesktopUpdateController;
};

export type RunningServer = {
  host: string;
  port: number;
  close(): Promise<void>;
};

function writeDiscoveryState(host: string, port: number): string | undefined {
  if (process.env.OURHOME_DESKTOP_LAUNCHER !== "1") return undefined;
  const localAppData = process.env.LOCALAPPDATA ?? process.env.APPDATA ?? "";
  const dataDirectory = process.env.OURHOME_DATA_DIR ?? join(localAppData, "OurHomeData");
  const statePath = join(dataDirectory, "server.json");
  mkdirSync(dataDirectory, { recursive: true });
  const temporary = `${statePath}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ host, port, pid: process.pid, updatedAt: new Date().toISOString() }), { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, statePath);
  return statePath;
}

function removeDiscoveryState(statePath: string | undefined): void {
  if (!statePath) return;
  try {
    const state = JSON.parse(readFileSync(statePath, "utf8")) as { pid?: unknown };
    if (state.pid === process.pid) unlinkSync(statePath);
  } catch { /* a stale or replaced discovery file is left for the next host to update */ }
}

/** Starts the loopback API and UI. All filesystem paths are explicit or module-relative. */
export async function startServer(options: ServerOptions = {}): Promise<RunningServer> {
  let aiChatRoot: string | undefined;
  if (process.env.OURHOME_DESKTOP_LAUNCHER === "1") {
    const installRoot = process.env.OURHOME_VELOPACK_ROOT;
    if (!installRoot) throw new Error("O launcher não informou a pasta portátil do OurHome para preparar o assistente.");
    aiChatRoot = (await ensureAiChatRoot(installRoot)).root;
  }
  const databasePath = options.databasePath ?? process.env.OURHOME_DB ?? "ourhome.sqlite";
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.PORT ?? 3031);
  const aiChat = aiChatRoot && process.env.OURHOME_DESKTOP_LAUNCHER === "1"
    ? createCodexChatRuntime({
        aiChatRoot,
        sqliteHome: join(aiChatRoot, "codex-home", "sqlite"),
        apiUrl: `http://127.0.0.1:${port}`,
        nodeExecutable: process.execPath,
      })
    : undefined;
  const db = openDatabase(databasePath);
  const mobileAccess = new MobileAccess(db);
  const lanController = new LanServerController(mobileAccess, ({ address, key, cert }) => {
    const lanApp = buildApp({
      database: db,
      host: address,
      networkAccess: true,
      https: { key, cert },
      mobileAccess,
      ...(aiChat ? { aiChat } : {}),
    });
    return {
      listen: async ({ host, port }) => lanApp.listen({ host, port }),
      close: async () => { await lanApp.close(); },
    };
  });
  let app: ReturnType<typeof buildApp>;
  try {
    app = buildApp({
      database: db,
      lanController,
      mobileAccess,
      host,
      ...(aiChat ? { aiChat } : {}),
      ...(options.desktopUpdates && !process.env.OURHOME_NETWORK_ACCESS
        ? { desktopUpdates: options.desktopUpdates, desktopUpdateHost: `${host}:${port}` }
        : {}),
    });
  } catch (error) {
    await aiChat?.close();
    db.close();
    throw error;
  }
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const publicRoot = options.publicRoot ?? resolve(moduleDirectory, "../public");

  app.addHook("onClose", async () => {
    await aiChat?.close();
    await lanController.stop();
    db.close();
  });

  try {
    if (existsSync(resolve(publicRoot, "index.html"))) {
      await app.register(fastifyStatic, { root: publicRoot, prefix: "/" });
      app.setNotFoundHandler((request, reply) => {
        if (request.url === "/api" || request.url.startsWith("/api/"))
          return reply.code(404).send({ error: { code: "not_found", message: "Rota não encontrada." } });
        return reply.sendFile("index.html");
      });
    }
    await app.listen({ host, port });
    if (process.env.OURHOME_DESKTOP_LAUNCHER === "1" && !process.env.OURHOME_TEST_INSTANCE_SUFFIX)
      lanController.startAutomatic();
  } catch (error) {
    await app.close().catch(() => undefined);
    throw error;
  }
  const discoveryPath = writeDiscoveryState(host, port);

  let closePromise: Promise<void> | undefined;
  return {
    host,
    port,
    close: () => {
      closePromise ??= app.close().finally(() => removeDiscoveryState(discoveryPath));
      return closePromise;
    },
  };
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  return !!entry && resolve(entry) === fileURLToPath(import.meta.url);
}

export function formatStartupError(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : "";
  const configuredPort = Number(process.env.PORT ?? 3031);
  const port = Number.isInteger(configuredPort) && configuredPort >= 1 && configuredPort <= 65535
    ? configuredPort
    : 3031;
  if (code === "EADDRINUSE") return `A porta local ${port} já está em uso. Feche outra instância do OurHome e tente novamente.`;
  if (code === "SQLITE_BUSY" || code === "SQLITE_CANTOPEN") return "Não foi possível abrir o banco de dados. Verifique se o arquivo está acessível e tente novamente.";
  return error instanceof Error ? error.message : "Falha desconhecida ao iniciar o OurHome.";
}

if (isDirectExecution()) {
  void (async () => {
    const launcherManaged = process.env.OURHOME_DESKTOP_LAUNCHER === "1";
    if (launcherManaged) console.log = (...values: unknown[]) => console.error(...values);
    let updates: DesktopUpdateController | undefined;
    let applyingUpdate = false;
    if (launcherManaged && process.env.OURHOME_DESKTOP_UPDATES === "1") {
      try {
        updates = createDesktopUpdateController((frame) => sendControl(frame));
      } catch (error) {
        const message = formatStartupError(error);
        writeControlError(message);
        console.error(`OurHome startup failed: ${message}`);
        process.exitCode = 1;
        return;
      }
    }

    let running: RunningServer;
    try {
      running = await startServer({ desktopUpdates: updates });
    } catch (error) {
      const message = formatStartupError(error);
      if (launcherManaged) writeControlError(message);
      console.error(`OurHome startup failed: ${message}`);
      process.exitCode = 1;
      return;
    }

    if (launcherManaged) {
      sendControl(`READY ${running.host} ${running.port}`);
      const decoder = new DesktopControlDecoder();
      let shutdownPromise: Promise<void> | undefined;
      const shutdown = async (apply: boolean) => {
        shutdownPromise ??= (async () => {
          const launcherPid = apply && updates ? tryReadLauncherPid() : null;
          await running.close();
          if (apply && updates) {
            const started = await coordinateDesktopApply(
              () => {
                if (launcherPid === null) throw new Error("O launcher não informou um PID válido para coordenar a atualização.");
                updates?.applyAfterLauncherExit();
              },
              sendControl,
              () => waitForProcessExit(launcherPid as number),
            ).catch((error: unknown) => {
              console.error(`Update apply was accepted but launcher exit could not be confirmed: ${String(error)}`);
              return false;
            });
            process.exitCode = started ? 0 : 1;
          } else {
            sendControl("STOPPED");
            process.stdin.destroy();
            process.exitCode = 0;
          }
        })();
        return shutdownPromise;
      };
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk: string) => {
        try {
          for (const line of decoder.push(chunk)) {
            if (line === `${DESKTOP_CONTROL_PREFIX} STOP`) void shutdown(false);
          }
        } catch (error) {
          console.error(`Invalid launcher control frame: ${String(error)}`);
          void shutdown(false);
        }
      });
      process.stdin.on("end", () => {
        try { decoder.finish(); } catch (error) { console.error(String(error)); }
        if (updates?.getState().status === "applying") applyingUpdate = true;
        void shutdown(applyingUpdate);
      });
      process.on("SIGINT", () => { void shutdown(false); });
      process.on("SIGTERM", () => { void shutdown(false); });
      if (updates) {
        const timer = setTimeout(() => { void updates?.check(); }, 15_000);
        timer.unref();
      }
      return;
    }

    let shutdownPromise: Promise<void> | undefined;
    const shutdown = () => {
      shutdownPromise ??= running.close();
      return shutdownPromise;
    };
    process.on("SIGINT", () => { void shutdown(); });
    process.on("SIGTERM", () => { void shutdown(); });
  })();
}

function tryReadLauncherPid(): number | null {
  const value = Number(process.env.OURHOME_DESKTOP_LAUNCHER_PID);
  if (!Number.isSafeInteger(value) || value <= 0 || value === process.pid) {
    return null;
  }
  return value;
}

async function waitForProcessExit(pid: number): Promise<void> {
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
      if (code === "ESRCH") return;
      if (code !== "EPERM") throw error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
  }
}

function writeControlError(message: string): void {
  const encoded = Buffer.from(message, "utf8").toString("base64");
  sendControl(`ERROR ${encoded}`);
}

function sendControl(frame: string): void {
  writeDesktopControlFrame((text) => process.stdout.write(text), frame);
}
