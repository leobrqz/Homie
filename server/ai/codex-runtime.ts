import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_ACTIONS, listHomeTools } from "./actions.js";
import type { AiChatRuntime } from "./chat-routes.js";

const MODEL = "gpt-6-luna";
const EFFORT = "max";
const APPROVAL_POLICY = "never";
const SANDBOX_MODE = "danger-full-access";
const RPC_TIMEOUT_MS = 30_000;
const STARTUP_TIMEOUT_MS = 90_000;
const TURN_TIMEOUT_MS = 180_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

type RpcId = string | number;
type RpcRecord = Record<string, unknown>;
type RpcResponse = { result?: unknown; error?: { code?: number; message?: string; data?: unknown } };
type RpcEvent = { method: string; params: RpcRecord };
type RpcHandler = (method: string, params: RpcRecord, id: RpcId) => Promise<unknown>;
type CodexConfig = Record<string, unknown> & {
  model?: unknown;
  model_reasoning_effort?: unknown;
  approval_policy?: unknown;
  sandbox_mode?: unknown;
  web_search?: unknown;
  mcp_servers?: Record<string, { enabled?: unknown } | unknown>;
  agents?: Record<string, unknown>;
  features?: Record<string, unknown>;
};

export type CodexChatRuntimeOptions = {
  aiChatRoot: string;
  sqliteHome: string;
  apiUrl: string;
  codexHome?: string;
  codexExecutable?: string;
  nodeExecutable?: string;
  mcpServerPath?: string;
};

type RuntimeStatus = { available: boolean; code?: string; message?: string; model: string; effort: string; nativeAudio?: boolean };
type ToolDefinition = { name: string; description?: string | null; inputSchema: unknown };
export type ChatMediaInput = { mimeType: string; dataUrl: string };
export function buildCodexUserInput(prompt: string, attachments: ChatMediaInput[] = []) {
  return [
    ...(prompt ? [{ type: "text" as const, text: prompt, text_elements: [] }] : []),
    ...attachments.map(file => file.mimeType.startsWith("image/") ? { type: "image" as const, url: file.dataUrl } : { type: "audio" as const, url: file.dataUrl }),
  ];
}

function appDataDirectory(): string {
  return process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
}

export function codexChildEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...source };
  delete env.OURHOME_AUDIO_OPENAI_API_KEY;
  return env;
}

export function supportsNativeAudio(inputModalities: unknown): boolean {
  return Array.isArray(inputModalities) && inputModalities.includes("audio");
}

export function serializeOurHomeToolResult(result: RpcRecord): string {
  const structured = result.structuredContent && typeof result.structuredContent === "object" ? result.structuredContent as RpcRecord : undefined;
  const hasStructuredResult = !result.isError && structured && Object.prototype.hasOwnProperty.call(structured, "result");
  const contentText = Array.isArray(result.content)
    ? result.content.map(item => item && typeof item === "object" && typeof (item as RpcRecord).text === "string" ? (item as RpcRecord).text as string : JSON.stringify(item)).join("\n")
    : undefined;
  const value = hasStructuredResult ? structured!.result : contentText ?? result ?? null;
  return typeof value === "string" ? value : JSON.stringify(value);
}

function codexExecutablePath(override?: string): string {
  if (override) return resolve(override);
  const appData = appDataDirectory();
  return resolve(appData, "npm", "node_modules", "@openai", "codex", "node_modules", "@openai", "codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe");
}

function userCodexHome(override?: string): string {
  return resolve(override ?? process.env.CODEX_HOME ?? join(homedir(), ".codex"));
}

function loopbackApiUrl(value: string): string {
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(host) && !/^127(?:\.\d{1,3}){3}$/.test(host))
    throw new Error("O broker do chat só aceita a API loopback do OurHome.");
  return url.origin;
}

function readMcpServerNames(configText: string): string[] {
  const names = new Set<string>();
  const section = /^\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))(?:\.[^\]]+)?\]\s*$/gm;
  for (const match of configText.matchAll(section)) {
    const name = match[1] ?? match[2] ?? match[3];
    if (!name || !/^[A-Za-z0-9_-]+$/.test(name))
      throw new Error("A configuração do Codex contém um servidor MCP com nome que o chat não consegue isolar com segurança.");
    names.add(name);
  }
  if (/^\s*mcp_servers\s*=/m.test(configText) && names.size === 0)
    throw new Error("A configuração do Codex usa um formato inline de MCP que o chat não consegue isolar com segurança.");
  return [...names];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function isInside(base: string, candidate: string): boolean {
  const pathFromBase = relative(base, candidate);
  return pathFromBase !== "" && pathFromBase !== ".." && !pathFromBase.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(pathFromBase);
}

function dynamicToolName(actionName: string): string {
  return `ourhome_${actionName.replace(/[.-]/g, "_")}`;
}

function errorStatus(error: unknown): RuntimeStatus {
  const detail = error instanceof Error ? error.message : "Falha desconhecida ao iniciar o Codex.";
  if (detail.includes("codex_cli_missing"))
    return { available: false, code: "codex_cli_unavailable", message: "O Codex CLI oficial não foi encontrado. Instale ou atualize o Codex para usar o chat OurHome.", model: MODEL, effort: EFFORT };
  if (detail.includes("codex_auth_missing") || detail.includes("codex_account_missing"))
    return { available: false, code: "codex_login_required", message: "O Codex não confirmou uma conta autenticada. Entre na sua conta pelo aplicativo/CLI oficial do Codex e tente novamente.", model: MODEL, effort: EFFORT };
  if (detail.includes("codex_model_unavailable"))
    return { available: false, code: "codex_model_unavailable", message: "O Codex instalado não disponibiliza gpt-6-luna com esforço max nesta conta.", model: MODEL, effort: EFFORT };
  if (detail.includes("codex_configuration_mismatch"))
    return { available: false, code: "codex_configuration_mismatch", message: "O Codex não confirmou Luna Max, approval never, sandbox danger-full-access e integrações externas desativadas.", model: MODEL, effort: EFFORT };
  if (detail.includes("timeout"))
    return { available: false, code: "codex_startup_timeout", message: "O App Server do Codex não respondeu a tempo. Confira se o Codex oficial está instalado e conectado, e tente novamente.", model: MODEL, effort: EFFORT };
  return { available: false, code: "codex_runtime_unavailable", message: "O App Server oficial do Codex não iniciou corretamente. Verifique a instalação do Codex e tente novamente.", model: MODEL, effort: EFFORT };
}

class JsonRpcProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly label: string;
  private readonly pending = new Map<RpcId, { method: string; resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  private readonly notificationHandlers = new Map<string, Set<(params: RpcRecord) => void>>();
  private readonly generalHandlers = new Set<(event: RpcEvent) => void>();
  private buffer = "";
  private nextId = 1;
  private startupError: Error | undefined;
  private stderrBuffer = "";
  private closed = false;
  private requestHandler: RpcHandler | undefined;
  private readonly jsonRpcVersion: boolean;

  constructor(executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, label: string, requestHandler?: RpcHandler, jsonRpcVersion = false) {
    this.label = label;
    this.requestHandler = requestHandler;
    this.jsonRpcVersion = jsonRpcVersion;
    this.child = spawn(executable, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child.once("spawn", () => { if (process.env.OURHOME_CODEX_DEBUG === "1") console.error(`[OurHome RPC ${this.label}] process started`); });
    this.child.stdout.setEncoding("utf8").on("data", chunk => this.onData(chunk));
    this.child.stderr.setEncoding("utf8").on("data", chunk => {
      this.stderrBuffer = `${this.stderrBuffer}${String(chunk)}`.slice(-1_000);
      if (process.env.OURHOME_CODEX_DEBUG === "1") console.error(`[OurHome RPC ${this.label}] stderr received (${String(chunk).length} chars)`);
    });
    this.child.on("error", error => this.failPending(error));
    this.child.on("close", code => {
      this.closed = true;
      this.startupError ??= new Error(`App Server Codex encerrou antes de concluir a solicitação (exit ${code ?? "desconhecido"})${this.stderrBuffer.trim() ? `: ${this.stderrBuffer.trim()}` : "."}`);
      this.failPending(this.startupError);
    });
  }

  on(method: string, handler: (params: RpcRecord) => void): () => void {
    const handlers = this.notificationHandlers.get(method) ?? new Set<(params: RpcRecord) => void>();
    handlers.add(handler);
    this.notificationHandlers.set(method, handlers);
    return () => handlers.delete(handler);
  }

  onAny(handler: (event: RpcEvent) => void): () => void {
    this.generalHandlers.add(handler);
    return () => this.generalHandlers.delete(handler);
  }

  setRequestHandler(handler: RpcHandler): void { this.requestHandler = handler; }

  notify(method: string, params: RpcRecord = {}): void {
    this.write({ method, params });
  }

  request<T>(method: string, params: RpcRecord = {}, timeoutMs = RPC_TIMEOUT_MS, requestId?: RpcId): Promise<T> {
    const id = requestId ?? this.nextId++;
    if (this.pending.has(id)) return Promise.reject(new Error(`A solicitação ${method} repetiu um identificador JSON-RPC ainda em uso.`));
    return new Promise<T>((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (process.env.OURHOME_CODEX_DEBUG === "1") console.error(`[OurHome RPC ${this.label}] timed out: ${method}, id=${String(id)}`);
        rejectRequest(new Error(`${this.label}: ${method} timeout no App Server Codex.`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve: value => resolveRequest(value as T), reject: rejectRequest, timer });
      try {
        if (process.env.OURHOME_CODEX_DEBUG === "1") console.error(`[OurHome RPC ${this.label}] sending ${method}, id=${String(id)}`);
        this.write({ method, id, params });
      }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectRequest(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    try {
      if (!this.child.exitCode && !this.child.killed) {
        this.notify("exit", {});
        this.child.stdin.end();
      }
    } catch { /* process already ended */ }
    await Promise.race([
      new Promise<void>(resolveClose => this.child.once("close", () => resolveClose())),
      new Promise<void>(resolveDelay => setTimeout(resolveDelay, 5000)),
    ]);
    if (!this.closed) {
      this.child.kill();
      await new Promise<void>(resolveClose => this.child.once("close", () => resolveClose()));
    }
  }

  private write(message: RpcRecord): void {
    if (this.closed || this.child.exitCode !== null) throw this.startupError ?? new Error("App Server Codex não está em execução.");
    this.child.stdin.write(`${JSON.stringify(this.jsonRpcVersion ? { jsonrpc: "2.0", ...message } : message)}\n`);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    while (true) {
      const newline = this.buffer.indexOf("\n");
      if (newline < 0) return;
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message: RpcRecord;
      try { message = JSON.parse(line) as RpcRecord; } catch { continue; }
      const id = message.id as RpcId | undefined;
      if (process.env.OURHOME_CODEX_DEBUG === "1") console.error(`[OurHome RPC ${this.label}] received ${typeof id === "undefined" ? "notification" : `id=${String(id)}`} ${String(message.method ?? (message.error ? "error" : "response"))}`);
      if (id !== undefined && this.pending.has(id)) {
        const entry = this.pending.get(id)!;
        this.pending.delete(id);
        clearTimeout(entry.timer);
        const response = message as RpcResponse;
        if (response.error) entry.reject(new Error(`${entry.method} falhou no App Server Codex (${response.error.code ?? "RPC"}): ${response.error.message ?? "erro não informado"}`));
        else entry.resolve(response.result);
        continue;
      }
      if (id !== undefined && typeof message.method === "string") {
        const method = message.method;
        const params = (message.params && typeof message.params === "object" ? message.params : {}) as RpcRecord;
        void (async () => {
          try {
            if (!this.requestHandler) throw new Error("Pedido do App Server não autorizado pelo broker OurHome.");
            const result = await this.requestHandler(method, params, id);
            this.write({ id, result });
          } catch (error) {
            this.write({ id, error: { code: -32601, message: error instanceof Error ? error.message : "Pedido não autorizado." } });
          }
        })();
        continue;
      }
      if (typeof message.method === "string") {
        const event = { method: message.method, params: (message.params && typeof message.params === "object" ? message.params : {}) as RpcRecord };
      if (process.env.OURHOME_CODEX_DEBUG === "1" && event.method === "configWarning")
        console.error(`[OurHome Codex config warning] ${String(event.params.summary ?? "warning")}`);
        for (const handler of this.notificationHandlers.get(event.method) ?? []) handler(event.params);
        for (const handler of this.generalHandlers) handler(event);
      }
    }
  }

  private failPending(error: Error): void {
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(error);
    }
  }
}

class OurHomeMcpProcess {
  private readonly rpc: JsonRpcProcess;
  private readonly mcpTools: ToolDefinition[];
  readonly actionsByDynamicName = new Map<string, string>();
  readonly dynamicTools: Array<{ type: "function"; name: string; description: string; inputSchema: unknown }>;

  private constructor(rpc: JsonRpcProcess, tools: ToolDefinition[]) {
    this.rpc = rpc;
    this.mcpTools = tools;
    this.dynamicTools = tools.map(tool => {
      const name = dynamicToolName(tool.name);
      this.actionsByDynamicName.set(name, tool.name);
      return { type: "function" as const, name, description: tool.description ?? tool.name, inputSchema: tool.inputSchema };
    });
    if (new Set(this.dynamicTools.map(tool => tool.name)).size !== this.dynamicTools.length || this.dynamicTools.some(tool => tool.name.length > 64 || !/^ourhome_[A-Za-z0-9_]+$/.test(tool.name)))
      throw new Error("O catálogo MCP OurHome contém um nome incompatível com dynamicTools.");
  }

  static async start(options: { nodeExecutable: string; mcpServerPath: string; cwd: string; apiUrl: string; memberId: string; chatId: string }): Promise<OurHomeMcpProcess> {
    const env = {
      ...codexChildEnvironment(),
      OURHOME_API_URL: loopbackApiUrl(options.apiUrl),
      OURHOME_MEMBER_ID: options.memberId,
      OURHOME_CHAT_ID: options.chatId,
      OURHOME_MCP_INSTANCE_ID: `codex-${process.pid}-${Date.now()}`,
    };
    const mcpArgs = options.mcpServerPath.endsWith(".ts")
      ? ["--import", "tsx", options.mcpServerPath]
      : [options.mcpServerPath];
    const rpc = new JsonRpcProcess(options.nodeExecutable, mcpArgs, options.cwd, env, "MCP OurHome stdio", undefined, true);
    try {
      const initialized = await rpc.request<{ protocolVersion?: string }>("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ourhome-codex-broker", version: "0.1.8" } });
      if (initialized.protocolVersion !== "2025-06-18") throw new Error("O servidor MCP OurHome não negociou a versão de protocolo exigida pelo Codex.");
      rpc.notify("notifications/initialized", {});
      const result = await rpc.request<{ tools?: ToolDefinition[] }>("tools/list", {});
      const tools = result.tools ?? [];
      const expected = listHomeTools();
      const names = new Set(expected.map(entry => entry.name));
      if (tools.length !== expected.length || tools.some(tool => !names.has(tool.name)) || names.size !== tools.length)
        throw new Error("O servidor MCP OurHome não corresponde ao catálogo de ações do backend.");
      return new OurHomeMcpProcess(rpc, tools);
    } catch (error) {
      await rpc.close();
      throw error;
    }
  }

  async call(action: string, args: unknown, callId: string): Promise<unknown> {
    if (!this.mcpTools.some(tool => tool.name === action) || !HOME_ACTIONS.some(tool => tool.name === action))
      throw new Error("O broker bloqueou uma ferramenta fora do catálogo MCP OurHome.");
    return this.rpc.request("tools/call", { name: action, arguments: args }, 60_000, callId);
  }

  async close(): Promise<void> { await this.rpc.close(); }
}

type CodexSessionOptions = CodexChatRuntimeOptions & {
  executable: string;
  nodeExecutable: string;
  mcpServerPath: string;
  codexHome: string;
  mcpServerNames: string[];
  workspacePath: string;
  apiUrl: string;
  chatId: string;
  memberId: string;
};

class CodexChatSession {
  readonly chatId: string;
  readonly memberId: string;
  threadId = "";
  private readonly options: CodexSessionOptions;
  private readonly rpc: JsonRpcProcess;
  private readonly mcp: OurHomeMcpProcess;
  private readonly notificationRemovers: Array<() => void> = [];
  private readonly dynamicToolCalls = new Set<string>();
  private readonly unexpectedRequests: string[] = [];
  private readonly itemTypes = new Set<string>();
  private readonly assistantTextByTurn = new Map<string, string>();
  private activeDeltaHandler?: (delta: string) => void;
  private activeWriteHandler?: () => void;
  private activeTurnId?: string;
  private earlyTurnDeltas: Array<{ turnId: string; delta: string }> = [];
  private readonly completedTurns: Array<{ threadId: string; turn: RpcRecord }> = [];
  private busy = false;

  private constructor(options: CodexSessionOptions, rpc: JsonRpcProcess, mcp: OurHomeMcpProcess) {
    this.options = options;
    this.chatId = options.chatId;
    this.memberId = options.memberId;
    this.rpc = rpc;
    this.mcp = mcp;
    rpc.setRequestHandler((method, params, id) => this.handleAppServerRequest(method, params, id));
    this.notificationRemovers.push(rpc.on("turn/completed", params => {
      if (params.turn && typeof params.turn === "object") this.completedTurns.push({ threadId: String(params.threadId ?? ""), turn: params.turn as RpcRecord });
    }));
    this.notificationRemovers.push(rpc.on("item/started", params => this.recordItem(params.item)));
    this.notificationRemovers.push(rpc.on("item/completed", params => this.recordItem(params.item, params.turnId)));
    this.notificationRemovers.push(rpc.on("item/agentMessage/delta", params => {
      const turnId = typeof params.turnId === "string" ? params.turnId : "";
      const itemId = typeof params.itemId === "string" ? params.itemId : "";
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (!turnId || !itemId || !delta) return;
      this.assistantTextByTurn.set(`${turnId}:${itemId}`, `${this.assistantTextByTurn.get(`${turnId}:${itemId}`) ?? ""}${delta}`);
      if (this.busy && !this.activeTurnId) this.earlyTurnDeltas.push({ turnId, delta });
      if (turnId === this.activeTurnId) this.activeDeltaHandler?.(delta);
    }));
    rpc.onAny(event => {
      if (event.method === "turn/completed") {
        const turn = event.params.turn as RpcRecord | undefined;
        const items = Array.isArray(turn?.items) ? turn.items as RpcRecord[] : [];
        for (const item of items) this.recordItem(item, typeof turn?.id === "string" ? turn.id : undefined);
      }
    });
  }

  static async start(options: CodexSessionOptions, existingThreadId: string | null, agents: string, instructions: string): Promise<CodexChatSession> {
    const workspacePath = resolve(options.workspacePath);
    const workspaceRoot = resolve(options.aiChatRoot, "workspace");
    if (!isInside(workspaceRoot, workspacePath))
      throw new Error("O workspace da conversa está fora de ai-chat/workspace.");
    const workspaceInfo = await stat(workspacePath).catch(() => null);
    if (!workspaceInfo?.isDirectory()) throw new Error("O workspace exclusivo da conversa não foi preparado.");
    const mcp = await OurHomeMcpProcess.start({ nodeExecutable: options.nodeExecutable, mcpServerPath: options.mcpServerPath, cwd: workspacePath, apiUrl: options.apiUrl, memberId: options.memberId, chatId: options.chatId });
    const args = ["app-server", "--listen", "stdio://", ...buildConfigArguments(options.sqliteHome, join(options.aiChatRoot, "codex-home", "logs"), options.mcpServerNames)];
    const rpc = new JsonRpcProcess(options.executable, args, options.aiChatRoot, { ...codexChildEnvironment(), CODEX_HOME: options.codexHome }, "Codex App Server");
    const session = new CodexChatSession(options, rpc, mcp);
    try {
      await session.initialize(existingThreadId, agents, instructions);
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  async sendTurn(prompt: string, attachments: Array<{ mimeType: string; dataUrl: string }> = [], onDelta?: (delta: string) => void, onWriteStart?: () => void): Promise<{ text: string; threadId: string; model: string; effort: string }> {
    if (this.busy) throw new Error("Esta conversa já está processando outra mensagem.");
    this.busy = true;
    this.dynamicToolCalls.clear();
    this.unexpectedRequests.length = 0;
    this.itemTypes.clear();
    this.activeDeltaHandler = onDelta;
    this.activeWriteHandler = onWriteStart;
    this.activeTurnId = undefined;
    this.earlyTurnDeltas = [];
    const turnCount = this.completedTurns.filter(entry => entry.threadId === this.threadId).length;
    try {
      const started = await this.rpc.request<RpcRecord>("turn/start", {
        threadId: this.threadId,
        model: MODEL,
        effort: EFFORT,
        approvalPolicy: APPROVAL_POLICY,
        sandboxPolicy: { type: "dangerFullAccess" },
        environments: [],
        input: buildCodexUserInput(prompt, attachments),
      }, RPC_TIMEOUT_MS);
      const turnStart = (started.turn as RpcRecord | undefined)?.id;
      this.activeTurnId = typeof turnStart === "string" ? turnStart : undefined;
      if (this.activeTurnId) {
        for (const entry of this.earlyTurnDeltas)
          if (entry.turnId === this.activeTurnId) this.activeDeltaHandler?.(entry.delta);
        this.earlyTurnDeltas = [];
      }
      const deadline = Date.now() + TURN_TIMEOUT_MS;
      let completion: RpcRecord | undefined;
      while (Date.now() < deadline) {
        const current = this.completedTurns.filter(entry => entry.threadId === this.threadId);
        if (current.length > turnCount) { completion = current[current.length - 1].turn; break; }
        await new Promise(resolveDelay => setTimeout(resolveDelay, 50));
      }
      if (!completion) throw new Error("O Codex não concluiu a resposta antes do limite de tempo.");
      if (completion.status !== "completed") {
        const providerError = completion.error && typeof completion.error === "object" ? completion.error as RpcRecord : {};
        const { code, retryAt } = classifyCodexTurnFailure(providerError);
        const failure = new Error(`Codex turn failed: ${code}`) as Error & { code: string; retryAt?: string };
        failure.code = code;
        if (retryAt) failure.retryAt = new Date(retryAt).toISOString();
        throw failure;
      }
      if (this.unexpectedRequests.length > 0 || [...this.itemTypes].some(type => ["commandExecution", "fileChange", "mcpToolCall", "webSearch", "imageView", "collabToolCall"].includes(type)))
        throw new Error("O App Server tentou usar uma ferramenta externa ao catálogo MCP OurHome; a resposta foi bloqueada.");
      const items = Array.isArray(completion.items) ? completion.items as RpcRecord[] : [];
      const finalMessage = [...items].reverse().find(item => item.type === "agentMessage");
      let text = typeof finalMessage?.text === "string" ? finalMessage.text : "";
      if (!text) {
        const turnId = typeof completion.id === "string" ? completion.id : "";
        text = [...this.assistantTextByTurn.entries()].filter(([key]) => key.startsWith(`${turnId}:`)).map(([, value]) => value).join("");
      }
      if (!text.trim()) throw new Error("O Codex concluiu o turno sem produzir uma resposta de texto.");
      return { text: text.trim(), threadId: this.threadId, model: MODEL, effort: EFFORT };
    } finally {
      this.activeDeltaHandler = undefined;
      this.activeWriteHandler = undefined;
      this.activeTurnId = undefined;
      this.busy = false;
    }
  }

  async close(): Promise<void> {
    for (const remove of this.notificationRemovers) remove();
    await Promise.allSettled([this.rpc.close(), this.mcp.close()]);
  }

  private async initialize(existingThreadId: string | null, agents: string, instructions: string): Promise<void> {
    const initialized = await this.rpc.request<RpcRecord>("initialize", {
      clientInfo: { name: "ourhome_codex_chat", title: "OurHome", version: "0.1.8" },
      capabilities: { experimentalApi: true },
    }, STARTUP_TIMEOUT_MS);
    if (!initialized) throw new Error("O App Server Codex não aceitou a inicialização experimental requerida.");
    this.rpc.notify("initialized", {});
    const account = await this.rpc.request<RpcRecord>("account/read", {});
    if (!account?.account) throw new Error("codex_account_missing: O App Server não confirmou uma conta Codex autenticada.");
    await verifyChatWorkspaceFiles(this.options.aiChatRoot);
    const { config } = await validateEffectiveConfig(this.rpc, this.options.workspacePath);
    await verifyModel(this.rpc);
    if (existingThreadId) {
      const resumed = await this.rpc.request<{ thread?: { id?: string } }>("thread/resume", {
        threadId: existingThreadId,
        cwd: this.options.workspacePath,
        model: MODEL,
        approvalPolicy: APPROVAL_POLICY,
        sandbox: SANDBOX_MODE,
        baseInstructions: agents,
        developerInstructions: instructions,
      });
      this.threadId = resumed.thread?.id ?? existingThreadId;
    } else {
      const started = await this.rpc.request<{ thread?: { id?: string } }>("thread/start", {
        model: MODEL,
        cwd: this.options.workspacePath,
        approvalPolicy: APPROVAL_POLICY,
        sandbox: SANDBOX_MODE,
        environments: [],
        dynamicTools: this.mcp.dynamicTools,
        baseInstructions: agents,
        developerInstructions: instructions,
        serviceName: "ourhome_codex_chat",
      });
      if (!started.thread?.id) throw new Error("thread/start não devolveu uma sessão do Codex para esta conversa.");
      this.threadId = started.thread.id;
    }
    const changedSummary = config.model_reasoning_summary === "none" ? "concise" : "none";
    const settingsEvent = waitForNotification<RpcRecord>(this.rpc, "thread/settings/updated", params => params.threadId === this.threadId);
    await this.rpc.request("thread/settings/update", {
      threadId: this.threadId,
      model: MODEL,
      effort: EFFORT,
      approvalPolicy: APPROVAL_POLICY,
      sandboxPolicy: { type: "dangerFullAccess" },
      environments: [],
      summary: changedSummary,
    });
    const updated = await settingsEvent;
    const settings = updated.threadSettings as RpcRecord | undefined;
    if (!settings || !Array.isArray(settings.environments) || settings.environments.length !== 0 || settings.model !== MODEL || settings.effort !== EFFORT || settings.approvalPolicy !== APPROVAL_POLICY || (settings.sandboxPolicy as RpcRecord | undefined)?.type !== "dangerFullAccess")
      throw new Error("O App Server não confirmou environments:[] com Luna Max, approval never e sandbox danger-full-access para a conversa.");
    await verifyAppsNotCallable(this.rpc, this.threadId);
    await verifyNoExternalMcp(this.rpc, this.threadId);
  }

  private recordItem(itemValue: unknown, turnIdValue?: unknown): void {
    if (!itemValue || typeof itemValue !== "object") return;
    const item = itemValue as RpcRecord;
    const type = typeof item.type === "string" ? item.type : "";
    if (!type) return;
    this.itemTypes.add(type);
    if (type === "agentMessage" && typeof item.text === "string" && typeof turnIdValue === "string") {
      const key = `${turnIdValue}:${String(item.id ?? "")}`;
      this.assistantTextByTurn.set(key, item.text);
    }
    if (type === "dynamicToolCall" && typeof item.tool === "string") this.dynamicToolCalls.add(item.tool);
  }

  private async handleAppServerRequest(method: string, params: RpcRecord, id: RpcId): Promise<unknown> {
    if (method !== "item/tool/call") {
      this.unexpectedRequests.push(method);
      throw new Error("O broker aceita somente chamadas dinâmicas tipadas do OurHome.");
    }
    const tool = typeof params.tool === "string" ? params.tool : "";
    const action = this.mcp.actionsByDynamicName.get(tool);
    if (!action || !HOME_ACTIONS.some(entry => entry.name === action)) {
      this.unexpectedRequests.push(`dynamic-tool:${tool}`);
      throw new Error("Ferramenta fora do catálogo OurHome.");
    }
    if (HOME_ACTIONS.find(entry => entry.name === action)?.writes) this.activeWriteHandler?.();
    const result = await this.mcp.call(action, params.arguments, String(id)) as RpcRecord;
    const text = serializeOurHomeToolResult(result);
    return { contentItems: [{ type: "inputText", text }], success: !result?.isError };
  }
}

export function classifyCodexTurnFailure(error: RpcRecord): { code: string; retryAt?: number } {
  const info = error.codexErrorInfo;
  const infoName = typeof info === "string" ? info : info && typeof info === "object" ? Object.keys(info)[0] ?? "" : "";
  const providerCode = (infoName || String(error.code ?? "")).toLowerCase();
  const message = typeof error.message === "string" ? error.message : "";
  const providerCodeKnown = /usage[_ .-]?limit|rate[_ .-]?limit|sessionbudget|spendlimit|auth|login|account|connect|network|transport|responsestream/.test(providerCode);
  const diagnostic = providerCodeKnown ? providerCode : message.toLowerCase();
  const code = /usage[_ .-]?limit|rate[_ .-]?limit|sessionbudget|spendlimit|quota/i.test(diagnostic) ? "codex_usage_limit"
    : /auth|login|account|unauthorized/i.test(diagnostic) ? "codex_login_required"
      : /connect|network|transport|responsestream/.test(diagnostic) ? "codex_connection_failed" : "codex_execution_failed";
  const retryAt = code === "codex_usage_limit" ? findRetryAt(error) : undefined;
  return { code, ...(retryAt ? { retryAt } : {}) };
}

function findRetryAt(error: RpcRecord): number | undefined {
  const explicitKeys = ["retryAt", "retry_at"];
  const pending: unknown[] = [error, error.data, error.details, error.metadata, error.additionalDetails];
  const seen = new Set<object>();
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    const record = value as RpcRecord;
    if (typeof record.usedPercent === "number" && record.usedPercent >= 100 && typeof record.resetsAt === "number") {
      const resetAt = record.resetsAt > 1_000_000_000_000 ? record.resetsAt : record.resetsAt * 1000;
      if (Number.isFinite(resetAt) && resetAt > Date.now()) return resetAt;
    }
    for (const [key, item] of Object.entries(value)) {
      if (explicitKeys.includes(key) && (typeof item === "string" || typeof item === "number")) {
        const parsed = typeof item === "number"
          ? item > 1_000_000_000_000 ? item : item > 1_000_000_000 ? item * 1000 : Number.NaN
          : /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(item) ? Date.parse(item) : Number.NaN;
        if (Number.isFinite(parsed) && parsed > Date.now()) return parsed;
      }
      if (item && typeof item === "object") pending.push(item);
    }
  }
  return undefined;
}

function buildConfigArguments(sqliteHome: string, logDir: string, mcpServerNames: string[]): string[] {
  const values = [
    `model=${tomlString(MODEL)}`,
    `model_reasoning_effort=${tomlString(EFFORT)}`,
    `approval_policy=${tomlString(APPROVAL_POLICY)}`,
    `sandbox_mode=${tomlString(SANDBOX_MODE)}`,
    `sqlite_home=${tomlString(sqliteHome)}`,
    `log_dir=${tomlString(logDir)}`,
    "features.shell_tool=false",
    "features.apps=false",
    "features.plugins=false",
    "features.hooks=false",
    "features.multi_agent=false",
    "features.multi_agent_v2=false",
    "features.view_image=false",
    "agents.enabled=false",
    'web_search="disabled"',
    "project_root_markers=[]",
  ];
  for (const name of mcpServerNames) values.push(`mcp_servers.${name}={command="",enabled=false}`);
  return values.flatMap(value => ["-c", value]);
}

async function verifyChatWorkspaceFiles(chatRoot: string): Promise<void> {
  for (const path of [join(chatRoot, ".codex", "config.toml"), join(chatRoot, "AGENTS.md"), join(chatRoot, "INSTRUCTIONS.md")]) {
    if (!(await stat(path).catch(() => null))?.isFile())
      throw new Error("codex_workspace_files_missing: Os arquivos locais de configuração e instruções do chat não estão completos.");
  }
}

async function validateEffectiveConfig(rpc: JsonRpcProcess, cwd: string): Promise<{ config: CodexConfig; model: string }> {
  const configResult = await rpc.request<{ config?: CodexConfig }>("config/read", { cwd });
  const config = configResult.config ?? {};
  const mcpServers = config.mcp_servers ?? {};
  const enabledMcp = Object.entries(mcpServers).filter(([, entry]) => {
    if (!entry || typeof entry !== "object") return true;
    return (entry as { enabled?: unknown }).enabled !== false;
  });
  const localOurHomeMcp = mcpServers.ourhome;
  const localOurHomeMcpDisabled = Boolean(localOurHomeMcp && typeof localOurHomeMcp === "object" && (localOurHomeMcp as { enabled?: unknown }).enabled === false);
  if (config.model !== MODEL || config.model_reasoning_effort !== EFFORT || config.approval_policy !== APPROVAL_POLICY || config.sandbox_mode !== SANDBOX_MODE || config.web_search !== "disabled" || config.features?.shell_tool !== false || config.features?.apps !== false || config.features?.plugins !== false || config.features?.hooks !== false || config.features?.multi_agent !== false || config.features?.multi_agent_v2 !== false || config.features?.view_image !== false || config.agents?.enabled !== false || enabledMcp.length > 0 || !localOurHomeMcpDisabled || !Array.isArray(config.project_root_markers) || config.project_root_markers.length !== 0)
    throw new Error(`codex_configuration_mismatch: config/read divergente: ${JSON.stringify({ model: config.model, effort: config.model_reasoning_effort, approval: config.approval_policy, sandbox: config.sandbox_mode, webSearch: config.web_search, shell: config.features?.shell_tool, apps: config.features?.apps, plugins: config.features?.plugins, hooks: config.features?.hooks, multiAgentV1: config.features?.multi_agent, multiAgentV2: config.features?.multi_agent_v2, agents: config.agents?.enabled, viewImage: config.features?.view_image, mcpCount: Object.keys(mcpServers).length, enabledMcpCount: enabledMcp.length, mcpNames: Object.keys(mcpServers), localOurHomeMcpRegisteredAndDisabled: localOurHomeMcpDisabled })}.`);
  return { config, model: MODEL };
}

async function verifyModel(rpc: JsonRpcProcess): Promise<{ nativeAudio: boolean }> {
  const list = await rpc.request<{ data?: Array<{ id?: string; model?: string; supportedReasoningEfforts?: Array<{ reasoningEffort?: string }>; inputModalities?: string[] }> }>("model/list", { limit: 200, includeHidden: true });
  const model = (list.data ?? []).find(entry => (entry.model ?? entry.id) === MODEL);
  if (!model || !model.supportedReasoningEfforts?.some(entry => entry.reasoningEffort === EFFORT))
    throw new Error("codex_model_unavailable: O App Server não oferece gpt-6-luna com esforço max.");
  return { nativeAudio: supportsNativeAudio(model.inputModalities) };
}

async function verifyNoExternalMcp(rpc: JsonRpcProcess, threadId?: string): Promise<void> {
  const statuses = await rpc.request<{ data?: Array<{ runtimeStatus?: string | null; tools?: Record<string, unknown> }> }>("mcpServerStatus/list", {
    limit: 200,
    detail: "toolsAndAuthOnly",
    ...(threadId ? { threadId } : {}),
  });
  const rows = statuses.data ?? [];
  if (rows.some(entry => entry.runtimeStatus === "connected" || Object.keys(entry.tools ?? {}).length > 0))
    throw new Error("codex_configuration_mismatch: O App Server mantém ferramentas MCP externas disponíveis.");
}

async function verifyAppsNotCallable(rpc: JsonRpcProcess, threadId?: string): Promise<void> {
  const result = await rpc.request<{ apps?: Array<{ enabled?: boolean; callable?: boolean }> }>("app/installed", {
    forceRefresh: false,
    ...(threadId ? { threadId } : {}),
  });
  if ((result.apps ?? []).some(app => app.enabled === true || app.callable === true))
    throw new Error("codex_configuration_mismatch: O App Server mantém um app ou conector externo chamável.");
}

async function waitForNotification<T extends RpcRecord>(rpc: JsonRpcProcess, method: string, predicate: (params: T) => boolean, timeoutMs = 10_000): Promise<T> {
  return new Promise<T>((resolveEvent, rejectEvent) => {
    let unsubscribe: () => void = () => {};
    const timer = setTimeout(() => { unsubscribe(); rejectEvent(new Error(`${method} timeout no App Server Codex.`)); }, timeoutMs);
    unsubscribe = rpc.on(method, params => {
      const event = params as T;
      if (!predicate(event)) return;
      clearTimeout(timer);
      unsubscribe();
      resolveEvent(event);
    });
  });
}

export function createCodexChatRuntime(options: CodexChatRuntimeOptions): AiChatRuntime & { close(): Promise<void> } {
  const aiChatRoot = resolve(options.aiChatRoot);
  const sqliteHome = resolve(options.sqliteHome);
  const codexHome = userCodexHome(options.codexHome);
  const executable = codexExecutablePath(options.codexExecutable);
  const nodeExecutable = resolve(options.nodeExecutable ?? process.execPath);
  const compiledMcpPath = fileURLToPath(new URL("./mcp-stdio.js", import.meta.url));
  const sourceMcpPath = fileURLToPath(new URL("./mcp-stdio.ts", import.meta.url));
  const mcpServerPath = resolve(options.mcpServerPath ?? (existsSync(compiledMcpPath) ? compiledMcpPath : sourceMcpPath));
  const apiUrl = loopbackApiUrl(options.apiUrl);
  const sessions = new Map<string, CodexChatSession>();
  const startingSessions = new Map<string, Promise<CodexChatSession>>();
  let cachedStatus: RuntimeStatus | undefined;
  let statusExpiresAt = 0;
  let statusPromise: Promise<RuntimeStatus> | undefined;
  let mcpServerNamesPromise: Promise<string[]> | undefined;
  let closed = false;
  let closePromise: Promise<void> | undefined;

  async function getMcpServerNames(): Promise<string[]> {
    mcpServerNamesPromise ??= Promise.all([
      readFile(join(codexHome, "config.toml"), "utf8").catch(() => ""),
      readFile(join(aiChatRoot, ".codex", "config.toml"), "utf8").catch(() => ""),
    ]).then(contents => [...new Set(contents.flatMap(readMcpServerNames))]);
    return mcpServerNamesPromise;
  }

  async function verifyRuntimeFiles(): Promise<void> {
    if (process.platform !== "win32") throw new Error("O runtime oficial do chat só está disponível no host Windows portátil.");
    if (!isAbsolute(executable) || !(await stat(executable).catch(() => null))?.isFile()) throw new Error("codex_cli_missing: O binário nativo codex.exe do Codex instalado não foi encontrado.");
    await Promise.all([mkdir(sqliteHome, { recursive: true }), mkdir(join(aiChatRoot, "codex-home", "logs"), { recursive: true })]);
  }

  async function probe(): Promise<RuntimeStatus> {
    let rpc: JsonRpcProcess | undefined;
    try {
      await verifyRuntimeFiles();
      await verifyChatWorkspaceFiles(aiChatRoot);
      const mcpServerNames = await getMcpServerNames();
      const rpcArgs = ["app-server", "--listen", "stdio://", ...buildConfigArguments(sqliteHome, join(aiChatRoot, "codex-home", "logs"), mcpServerNames)];
      rpc = new JsonRpcProcess(executable, rpcArgs, aiChatRoot, { ...codexChildEnvironment(), CODEX_HOME: codexHome }, "Codex App Server");
      const initialized = await rpc.request<RpcRecord>("initialize", {
        clientInfo: { name: "ourhome_codex_status", title: "OurHome", version: "0.1.8" },
        capabilities: { experimentalApi: true },
      }, STARTUP_TIMEOUT_MS);
      if (!initialized) throw new Error("O App Server Codex não aceitou initialize com experimentalApi.");
      rpc.notify("initialized", {});
      const account = await rpc.request<RpcRecord>("account/read", {});
      if (!account.account) throw new Error("codex_account_missing: O App Server não confirmou a conta oficial autenticada.");
      await validateEffectiveConfig(rpc, join(aiChatRoot, "workspace"));
      const modelCapabilities = await verifyModel(rpc);
      await verifyAppsNotCallable(rpc);
      await verifyNoExternalMcp(rpc);
      return { available: true, model: MODEL, effort: EFFORT, ...modelCapabilities };
    } catch (error) {
      if (process.env.OURHOME_CODEX_DEBUG === "1") console.error(`[OurHome Codex status probe] ${error instanceof Error ? error.message : "Falha desconhecida"}`);
      return errorStatus(error);
    } finally {
      await rpc?.close();
    }
  }

  async function getStatus(): Promise<RuntimeStatus> {
    if (cachedStatus && Date.now() < statusExpiresAt) return cachedStatus;
    statusPromise ??= probe().finally(() => { statusPromise = undefined; });
    cachedStatus = await statusPromise;
    statusExpiresAt = Date.now() + 30_000;
    return cachedStatus;
  }

  async function getSession(input: { chatId: string; threadId: string | null; workspacePath: string; memberId: string }): Promise<CodexChatSession> {
    const existing = sessions.get(input.chatId);
    if (existing) return existing;
    let starting = startingSessions.get(input.chatId);
    if (!starting) {
      starting = (async () => {
        const status = await getStatus();
        if (!status.available) throw new Error(status.message ?? "O Codex não está disponível.");
        await verifyRuntimeFiles();
        const mcpServerNames = await getMcpServerNames();
        const agents = await readFile(join(aiChatRoot, "AGENTS.md"), "utf8");
        const instructions = await readFile(join(aiChatRoot, "INSTRUCTIONS.md"), "utf8");
        return CodexChatSession.start({
          ...options,
          aiChatRoot,
          sqliteHome,
          apiUrl,
          executable,
          nodeExecutable,
          mcpServerPath,
          codexHome,
          mcpServerNames,
          workspacePath: input.workspacePath,
          chatId: input.chatId,
          memberId: input.memberId,
        }, input.threadId, agents, instructions);
      })();
      startingSessions.set(input.chatId, starting);
    }
    try {
      const session = await starting;
      sessions.set(input.chatId, session);
      return session;
    } finally {
      if (startingSessions.get(input.chatId) === starting) startingSessions.delete(input.chatId);
    }
  }

  return {
    status: getStatus,
    async prepareConversation(chatId) {
      if (closed) throw new Error("O runtime de chat está encerrado.");
      if (!/^[0-9a-f-]{36}$/i.test(chatId)) throw new Error("O ID da conversa OurHome não é válido para criar o workspace.");
      const workspaceRoot = resolve(aiChatRoot, "workspace");
      const conversationRoot = resolve(workspaceRoot, chatId);
      if (!isInside(workspaceRoot, conversationRoot)) throw new Error("O workspace da conversa escapou de ai-chat/workspace.");
      await mkdir(conversationRoot, { recursive: true });
      return conversationRoot;
    },
    async sendTurn(input) {
      if (closed) throw new Error("O runtime de chat está encerrado.");
      const session = await getSession(input);
      if (closed) throw new Error("O runtime de chat está encerrado.");
      if (session.memberId !== input.memberId) throw new Error("A conversa não pertence ao morador autenticado desta solicitação.");
      return session.sendTurn(input.prompt, input.attachments ?? [], input.onDelta, input.onWriteStart);
    },
    async close() {
      closed = true;
      closePromise ??= (async () => {
        await Promise.allSettled([...startingSessions.values()]);
        const active = [...sessions.values()];
        sessions.clear();
        startingSessions.clear();
        await Promise.allSettled(active.map(session => session.close()));
      })();
      return closePromise;
    },
  };
}
