import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export const DESKTOP_API_HOST = "127.0.0.1";
export const DESKTOP_API_PORT = 3031;

export function getDesktopApiPort(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return DESKTOP_API_PORT;
  if (!/^\d+$/.test(value)) throw new Error("OURHOME_API_PORT deve ser uma porta TCP numérica de loopback.");
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
    throw new Error("OURHOME_API_PORT deve estar entre 1024 e 65535; o servidor permanece em 127.0.0.1.");
  return port;
}

export function createSidecarEnvironment(
  base: NodeJS.ProcessEnv,
  databasePath: string,
  dataDirectory: string,
  legacyTlsDirectory: string,
  port = DESKTOP_API_PORT,
): NodeJS.ProcessEnv {
  return {
    ...base,
    HOST: DESKTOP_API_HOST,
    PORT: String(port),
    OURHOME_DB: databasePath,
    OURHOME_DATA_DIR: dataDirectory,
    OURHOME_LEGACY_TLS_DIR: legacyTlsDirectory,
  };
}

type ChildMessage = { type?: unknown; host?: unknown; port?: unknown; message?: unknown };
type ChildSpawner = typeof spawn;

export type ServerSupervisorOptions = {
  nodeExecutable: string;
  entry: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  log: (stream: "stdout" | "stderr", text: string) => void;
  spawnChild?: ChildSpawner;
  fetchImpl?: typeof fetch;
  startupTimeoutMs?: number;
  port?: number;
};

export class ServerSupervisor {
  private child: ChildProcess | null = null;

  constructor(private readonly options: ServerSupervisorOptions) {}

  async start(): Promise<void> {
    if (this.child) throw new Error("O servidor local já foi iniciado pelo launcher.");
    const spawnChild = this.options.spawnChild ?? spawn;
    const child = spawnChild(this.options.nodeExecutable, [this.options.entry], {
      cwd: this.options.cwd,
      env: this.options.env,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    });
    this.child = child;
    child.stdout?.setEncoding("utf8").on("data", (text: string) => this.options.log("stdout", text));
    child.stderr?.setEncoding("utf8").on("data", (text: string) => this.options.log("stderr", text));

    try {
      await this.waitForChildReady(child);
      await this.waitForHttpReady(child);
    } catch (error) {
      this.child = null;
      if (child.connected) child.send({ type: "shutdown" });
      await this.waitForExit(child, 2_000);
      if (child.exitCode === null) child.kill();
      throw error;
    }
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    if (child.connected) child.send({ type: "shutdown" });
    await this.waitForExit(child, 8_000);
    if (child.exitCode === null) {
      child.kill();
      await this.waitForExit(child, 2_000);
    }
  }

  private waitForChildReady(child: ChildProcess): Promise<void> {
    return new Promise((resolveReady, rejectReady) => {
      let settled = false;
      let onMessage: (message: ChildMessage) => void = () => undefined;
      let onError: (error: Error) => void = () => undefined;
      let onExit: (code: number | null) => void = () => undefined;
      const timer = { handle: undefined as NodeJS.Timeout | undefined };
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (timer.handle) clearTimeout(timer.handle);
        child.off("message", onMessage);
        child.off("error", onError);
        child.off("exit", onExit);
        if (error) rejectReady(error);
        else resolveReady();
      };
      onMessage = (message: ChildMessage) => {
        if (message?.type === "startup-error") {
          finish(new Error(typeof message.message === "string" ? message.message : "Falha ao iniciar a API local."));
          return;
        }
        if (message?.type !== "ready") return;
        if (message.host !== DESKTOP_API_HOST || message.port !== (this.options.port ?? DESKTOP_API_PORT)) {
          finish(new Error("O servidor local tentou iniciar em um endereço inesperado."));
          return;
        }
        finish();
      };
      onError = (error: Error) => finish(new Error(`Não foi possível iniciar o servidor local: ${error.message}`));
      onExit = (code: number | null) => finish(new Error(`O servidor local encerrou antes de ficar pronto (código ${code ?? "desconhecido"}).`));
      timer.handle = setTimeout(() => finish(new Error("O servidor OurHome excedeu o tempo de inicialização.")), this.options.startupTimeoutMs ?? 30_000);
      child.on("message", onMessage);
      child.on("error", onError);
      child.on("exit", onExit);
    });
  }

  private async waitForHttpReady(child: ChildProcess): Promise<void> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const deadline = Date.now() + 12_000;
    let lastError = "A API local ainda não respondeu.";
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        const port = this.options.port ?? DESKTOP_API_PORT;
        const apiResponse = await fetchImpl(`http://${DESKTOP_API_HOST}:${port}/api/local-context`, {
          signal: AbortSignal.timeout(1_500),
        });
        if (!apiResponse.ok) throw new Error(`A API respondeu HTTP ${apiResponse.status}.`);
        const context: unknown = await apiResponse.json();
        if (!context || typeof context !== "object" || typeof (context as { setupRequired?: unknown }).setupRequired !== "boolean")
          throw new Error("A API local respondeu com um estado inválido.");

        const uiResponse = await fetchImpl(`http://${DESKTOP_API_HOST}:${port}/`, {
          signal: AbortSignal.timeout(1_500),
        });
        const html = await uiResponse.text();
        if (!uiResponse.ok || !html.includes('<div id="root"></div>') || !html.includes("OurHome"))
          throw new Error("Os arquivos da interface não estão disponíveis no pacote.");
        return;
      } catch (error) {
        lastError = error instanceof Error ? error.message : lastError;
        await delay(250);
      }
    }
    if (child.exitCode !== null) throw new Error("O servidor local encerrou durante a verificação de prontidão.");
    throw new Error(`A interface local não ficou pronta: ${lastError}`);
  }

  private waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
    if (child.exitCode !== null) return Promise.resolve();
    return new Promise((resolveExit) => {
      let onExit: () => void = () => undefined;
      const timeout = setTimeout(() => {
        child.off("exit", onExit);
        resolveExit();
      }, timeoutMs);
      onExit = () => {
        clearTimeout(timeout);
        resolveExit();
      };
      child.once("exit", onExit);
    });
  }
}
