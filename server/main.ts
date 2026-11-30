import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import { openDatabase } from "./core/db.js";
import { buildApp } from "./app.js";
import { MobileAccess } from "./mobile/mobile-access.js";
import { LanServerController } from "./mobile/lan-server.js";

export type ServerOptions = {
  databasePath?: string;
  host?: string;
  port?: number;
  publicRoot?: string;
};

export type RunningServer = {
  host: string;
  port: number;
  close(): Promise<void>;
};

/** Starts the loopback API and UI. All filesystem paths are explicit or module-relative. */
export async function startServer(options: ServerOptions = {}): Promise<RunningServer> {
  const databasePath = options.databasePath ?? process.env.OURHOME_DB ?? "ourhome.sqlite";
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.PORT ?? 3031);
  const db = openDatabase(databasePath);
  const mobileAccess = new MobileAccess(db);
  const lanController = new LanServerController(mobileAccess, ({ address, key, cert }) => {
    const lanApp = buildApp({
      database: db,
      host: address,
      networkAccess: true,
      https: { key, cert },
      mobileAccess,
    });
    return {
      listen: async ({ host, port }) => lanApp.listen({ host, port }),
      close: async () => { await lanApp.close(); },
    };
  });
  let app: ReturnType<typeof buildApp>;
  try {
    app = buildApp({ database: db, lanController, mobileAccess, host });
  } catch (error) {
    db.close();
    throw error;
  }
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const publicRoot = options.publicRoot ?? resolve(moduleDirectory, "../public");

  app.addHook("onClose", async () => {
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
  } catch (error) {
    await app.close().catch(() => undefined);
    throw error;
  }

  let closePromise: Promise<void> | undefined;
  return {
    host,
    port,
    close: () => {
      closePromise ??= app.close();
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
    let running: RunningServer;
    try {
      running = await startServer();
    } catch (error) {
      const message = formatStartupError(error);
      process.send?.({ type: "startup-error", message });
      console.error(`OurHome startup failed: ${message}`);
      process.exitCode = 1;
      process.disconnect?.();
      return;
    }

    process.send?.({ type: "ready", host: running.host, port: running.port });
    let shutdownPromise: Promise<void> | undefined;
    const shutdown = () => {
      shutdownPromise ??= running.close().then(() => {
        process.send?.({ type: "stopped" });
        process.disconnect?.();
      });
      return shutdownPromise;
    };
    process.on("message", (message: unknown) => {
      if (message && typeof message === "object" && "type" in message && message.type === "shutdown")
        void shutdown();
    });
    process.on("SIGINT", () => { void shutdown(); });
    process.on("SIGTERM", () => { void shutdown(); });
  })();
}
