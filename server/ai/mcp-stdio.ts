import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readInstalledPackageVersion } from "../package-version.js";
import { findHomeAction, listHomeTools, withActionIdempotency } from "./actions.js";

type RpcMessage = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
function getApiUrl(): string {
  const raw = process.env.OURHOME_API_URL;
  if (raw) {
    const url = new URL(raw);
    if (url.protocol !== "http:" || !isLoopback(url.hostname)) throw new Error("O MCP OurHome aceita somente o host local.");
    return url.origin;
  }
  const local = process.env.OURHOME_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "OurHomeData");
  const statePath = join(local, "server.json");
  try {
    const state = JSON.parse(readFileSync(statePath, "utf8")) as { host?: unknown; port?: unknown };
    if (typeof state.host === "string" && isLoopback(state.host) && typeof state.port === "number" && Number.isInteger(state.port) && state.port > 0 && state.port <= 65535)
      return `http://${state.host.includes(":") ? `[${state.host}]` : state.host}:${state.port}`;
  } catch { /* fall back to the documented local host */ }
  return `http://127.0.0.1:${Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3031}`;
}
function isLoopback(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, "");
  return value === "localhost" || value === "::1" || /^127(?:\.\d{1,3}){3}$/.test(value);
}
const apiUrl = getApiUrl();
const packageVersion = readInstalledPackageVersion(import.meta.url);
const supportedProtocols = ["2025-06-18", "2024-11-05"];
let negotiatedProtocol = "2024-11-05";
const memberId = process.env.OURHOME_MEMBER_ID ?? "";
const chatId = process.env.OURHOME_CHAT_ID ?? randomUUID();
const instanceId = process.env.OURHOME_MCP_INSTANCE_ID ?? randomUUID();
const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);
const rpcError = (id: RpcMessage["id"], code: number, message: string) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handle(message: RpcMessage): Promise<void> {
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") return;
  const id = message.id;
  const params = message.params ?? {};
  if (message.method === "notifications/initialized" || message.method.startsWith("notifications/")) return;
  if (message.method === "initialize") {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    negotiatedProtocol = supportedProtocols.includes(requested) ? requested : supportedProtocols[0];
    send({ jsonrpc: "2.0", id: id ?? null, result: {
      protocolVersion: negotiatedProtocol,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "ourhome", version: packageVersion },
    } });
    return;
  }
  if (message.method === "ping") {
    send({ jsonrpc: "2.0", id: id ?? null, result: {} });
    return;
  }
  if (message.method === "tools/list") {
    const tools = listHomeTools();
    send({ jsonrpc: "2.0", id: id ?? null, result: { tools: negotiatedProtocol === "2024-11-05"
      ? tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
      : tools } });
    return;
  }
  if (message.method !== "tools/call") {
    if (id !== undefined) rpcError(id, -32601, `Método MCP não suportado: ${message.method}`);
    return;
  }
  if (id === undefined) return;
  const name = typeof params.name === "string" ? params.name : "";
  const action = findHomeAction(name);
  if (!action) {
    send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: "Ferramenta OurHome desconhecida." }] } });
    return;
  }
  if (!memberId) {
    send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: "A sessão OurHome não recebeu um morador autenticado." }] } });
    return;
  }
  const input = typeof params.arguments === "object" && params.arguments !== null && !Array.isArray(params.arguments)
    ? params.arguments as Record<string, unknown>
    : {};
  const idempotencyKey = createHash("sha256").update(`${chatId}:${instanceId}:${String(id)}`).digest("hex");
  const parsed = action.input.safeParse(withActionIdempotency(name, input, idempotencyKey));
  if (!parsed.success) {
    send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: `Argumentos inválidos para ${name}; confira os campos exigidos.` }] } });
    return;
  }
  try {
    const response = await fetch(`${apiUrl}/api/ai/actions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ourhome-member-id": memberId },
      body: JSON.stringify({ name, input: parsed.data, idempotencyKey }),
      signal: AbortSignal.timeout(60_000),
    });
    const body: unknown = await response.json().catch(() => undefined);
    const validEnvelope = body !== null && typeof body === "object" && !Array.isArray(body) && Object.hasOwn(body, "result");
    const payload = validEnvelope ? (body as { result: unknown }).result : body;
    const isError = !response.ok || !validEnvelope;
    const textPayload = payload === undefined ? body ?? { error: { code: "invalid_response", message: "Resposta inválida do OurHome." } } : payload;
    send({ jsonrpc: "2.0", id, result: {
      isError,
      content: [{ type: "text", text: JSON.stringify(textPayload) }],
      ...(negotiatedProtocol === "2025-06-18" && !isError ? { structuredContent: { result: payload } } : {}),
    } });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "falha desconhecida";
    send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: `OurHome indisponível: ${detail}` }] } });
  }
}

let pending = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  pending += chunk;
  while (true) {
    const newline = pending.indexOf("\n");
    if (newline < 0) break;
    const line = pending.slice(0, newline).trim();
    pending = pending.slice(newline + 1);
    if (!line) continue;
    try { void handle(JSON.parse(line) as RpcMessage); }
    catch { rpcError(null, -32700, "JSON MCP inválido."); }
  }
});
process.stdin.on("end", () => { if (pending.trim()) { try { void handle(JSON.parse(pending) as RpcMessage); } catch { rpcError(null, -32700, "JSON MCP inválido."); } } });
