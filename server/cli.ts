import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { HOME_ACTIONS, withActionIdempotency } from "./ai/actions.js";

const EXIT = { ok: 0, usage: 2, offline: 3, actor: 4, domain: 5, server: 6 } as const;
const GROUPS = ["estoque", "faltas", "compras", "tarefas", "agenda", "contas", "despesas", "cadastros", "consultas"];
const GROUP_ALIASES: Record<string, string[]> = {
  estoque: ["estoque"], faltas: ["faltas"], compras: ["compras"], tarefas: ["tarefas"], agenda: ["agenda"],
  contas: ["contas"], despesas: ["contas", "despesas"], cadastros: ["cadastros"], consultas: ["consultas"],
};
type StateFile = { host: string; port: number; updatedAt: string; pid: number };
type CliConfig = { memberId?: string };

function configDir(): string {
  const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
  return join(local, "OurHomeData");
}
async function readState(): Promise<StateFile | undefined> {
  try {
    const raw = await readFile(join(configDir(), "server.json"), "utf8");
    const value = JSON.parse(raw) as Partial<StateFile>;
    if (typeof value.host === "string" && isLoopbackHost(value.host) && typeof value.port === "number" && Number.isInteger(value.port) && value.port > 0 && value.port <= 65535)
      return value as StateFile;
  } catch { /* use the documented loopback default */ }
  return undefined;
}
async function baseUrl(): Promise<string> {
  if (process.env.OURHOME_API_URL) return validateLocalUrl(process.env.OURHOME_API_URL);
  const state = await readState();
  const host = state?.host ?? "127.0.0.1";
  return `http://${host.includes(":") ? `[${host}]` : host}:${state?.port ?? 3031}`;
}
function isLoopbackHost(host: string): boolean { const value = host.replace(/^\[|\]$/g, ""); return value === "localhost" || value === "::1" || /^127(?:\.\d{1,3}){3}$/.test(value); }
function validateLocalUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" || !isLoopbackHost(url.hostname)) throw new Error("homie aceita apenas o host OurHome local.");
  return url.origin;
}
async function readConfig(): Promise<CliConfig> {
  try { return JSON.parse(await readFile(join(configDir(), "homie.json"), "utf8")) as CliConfig; }
  catch { return {}; }
}
function output(value: unknown, json: boolean): void {
  process.stdout.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`);
}
function actionFor(group: string, operation: string) {
  const permittedGroups = GROUP_ALIASES[group];
  if (!permittedGroups) return undefined;
  return HOME_ACTIONS.find((entry) => {
    const [prefix] = entry.name.split(".");
    const actionGroup = entry.group;
    const groupMatches = permittedGroups.includes(actionGroup) || group === "despesas" && prefix === "finance";
    return groupMatches && actionOperation(group, entry.name) === operation;
  });
}
function actionOperation(group: string, name: string): string {
  if (group === "estoque" || group === "compras") return name.replace(/^pantry\./, "");
  if (group === "faltas") return name.replace(/^pantry\.shortages\./, "");
  if (group === "tarefas") return name.replace(/^tasks\./, "");
  if (group === "agenda") return name.replace(/^agenda\./, "");
  if (group === "contas" || group === "despesas") return name.replace(/^finance\./, "");
  return name;
}
function groupActions(group: string) {
  return HOME_ACTIONS.filter((entry) => entry.group === group ||
    (group === "despesas" && entry.name.startsWith("finance.charges.")));
}
function printHelp(group?: string): void {
  if (group && GROUP_ALIASES[group]) {
    process.stdout.write(`homie ${group} <operação> (--data '<JSON>' | --data-base64 BASE64_UTF8) [--member-id ID] [--idempotency-key CHAVE] [--json]\n\n`);
    for (const entry of groupActions(group)) {
      const operation = actionOperation(group, entry.name);
      process.stdout.write(`  ${operation}\n    ${entry.description}\n`);
    }
    process.stdout.write("\nUse --data com argumentos JSON tipados; homie valida antes de enviar ao OurHome.\n");
    if (group === "cadastros") process.stdout.write("Catálogo: catalog.list (kind opcional), catalog.create ({kind,name,...}) e catalog.update ({id,name?,archived?,...}). archived:true remove das novas seleções sem apagar referências; archived:false restaura. Requer --idempotency-key nas gravações.\n");
    return;
  }
  process.stdout.write("OurHome homie — CLI local da casa\n\n");
  process.stdout.write("Uso: homie <grupo> <operação> (--data '<JSON>' | --data-base64 BASE64_UTF8) [opções]\n");
  process.stdout.write("     homie status [--json] | homie auth [--member-id ID] | homie help [grupo]\n\n");
  process.stdout.write(`Grupos: ${GROUPS.join(", ")}\n`);
  process.stdout.write("Exemplos:\n");
  process.stdout.write("  homie status\n  homie auth --member-id ID_DO_MORADOR\n");
  process.stdout.write("  homie compras shopping.create --data-base64 BASE64_UTF8_JSON --idempotency-key leite-2026-12-02\n");
  process.stdout.write("  homie faltas create --data-base64 BASE64_UTF8_JSON --idempotency-key tomate-2026-12-02\n\n");
  process.stdout.write("PowerShell: $json = '{\"description\":\"Leite (2 caixas)\",\"quantity\":\"2\"}'; $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)); homie compras shopping.create --data-base64 $b64 --idempotency-key leite-2026-12-02\n");
  process.stdout.write("Ajuda por grupo: homie help compras. Exit codes: 0 sucesso, 2 uso/argumentos, 3 host offline, 4 morador/autorização, 5 regra de domínio, 6 erro do host.\n");
}
function parseOptions(args: string[]): { data?: unknown; memberId?: string; idempotencyKey?: string; json: boolean } {
  const result: { data?: unknown; memberId?: string; idempotencyKey?: string; json: boolean } = { json: false };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--json") { result.json = true; continue; }
    if (flag === "--data" || flag === "--data-base64") {
      const raw = args[++index];
      if (!raw) throw new Error(`${flag} exige um objeto JSON${flag === "--data-base64" ? " UTF-8 em Base64" : ""}.`);
      try {
        if (flag === "--data-base64") {
          const bytes = Buffer.from(raw, "base64");
          if (!raw || bytes.toString("base64") !== raw) throw new Error("invalid base64");
          result.data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
        } else {
          result.data = JSON.parse(raw) as unknown;
        }
      } catch {
        throw new Error(flag === "--data-base64" ? "O valor de --data-base64 não é Base64 UTF-8 com JSON válido." : "O valor de --data não é JSON válido.");
      }
      continue;
    }
    if (flag === "--member-id") { result.memberId = args[++index]; if (!result.memberId) throw new Error("--member-id exige um ID."); continue; }
    if (flag === "--idempotency-key") { result.idempotencyKey = args[++index]; if (!result.idempotencyKey) throw new Error("--idempotency-key exige uma chave."); if (result.idempotencyKey.length < 8 || result.idempotencyKey.length > 100) throw new Error("--idempotency-key precisa ter entre 8 e 100 caracteres."); continue; }
    throw new Error(`Opção desconhecida: ${flag}`);
  }
  return result;
}
async function request<T>(url: string, memberId?: string, options: { method?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<{ status: number; data: T }> {
  const headers = new Headers();
  if (memberId) headers.set("x-ourhome-member-id", memberId);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(url, {
    method: options.method ?? "GET", headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(5000),
  });
  const data = await response.json().catch(() => undefined) as T;
  return { status: response.status, data };
}
function errorCode(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const error = (data as { error?: unknown }).error;
  return error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : undefined;
}
function exitFor(status: number, data: unknown): number {
  const code = errorCode(data);
  if (status === 401 || status === 403 || code === "invalid_actor" || code === "device_pairing_required") return EXIT.actor;
  if (status === 400 || status === 404 || status === 409 || status === 422) return EXIT.domain;
  return status >= 500 ? EXIT.server : EXIT.domain;
}
function offline(json: boolean, detail?: string): number {
  output(json
    ? { connected: false, state: "offline", expectedUrl: process.env.OURHOME_API_URL ?? "http://127.0.0.1:3031", action: "Abra ourhome.exe e tente novamente.", detail }
    : `OurHome está desligado ou não responde. Abra ourhome.exe e tente novamente. ${detail ?? "Host esperado em 127.0.0.1:3031."}`,
  json);
  return EXIT.offline;
}

async function run(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") { printHelp(); return EXIT.ok; }
  if (args[0] === "help" || args[0] === "--help") { printHelp(args[1]); return EXIT.ok; }
  if (args[1] === "--help" || args[1] === "-h") { printHelp(args[0]); return EXIT.ok; }
  let options: ReturnType<typeof parseOptions>;
  try { options = parseOptions(args.slice(args[0] === "status" || args[0] === "auth" ? 1 : 2)); }
  catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return EXIT.usage; }
  const base = await baseUrl();

  if (args[0] === "status") {
    try {
      const response = await request<{ setupRequired: boolean; context: Record<string, unknown> | null }>(`${base}/api/local-context`);
      if (response.status >= 400) { output(response.data, options.json); return exitFor(response.status, response.data); }
      const state = { connected: true, state: response.data.setupRequired ? "setup_required" : "connected", url: base, context: response.data.context, next: response.data.setupRequired ? "Configure a casa pela interface do OurHome." : "Use homie help para listar operações." };
      output(state, options.json);
      return EXIT.ok;
    } catch (error) { return offline(options.json, error instanceof Error ? error.message : String(error)); }
  }

  const saved = await readConfig();
  let memberId = options.memberId ?? saved.memberId;
  if (args[0] === "auth") {
    try {
      const context = await request<{ setupRequired?: boolean; context?: { memberId: string } }>(`${base}/api/local-context`);
      if (context.data.setupRequired || !context.data.context) {
        output({ error: "setup_required", message: "Configure a casa pela interface do OurHome antes de selecionar um morador." }, options.json);
        return EXIT.domain;
      }
      const members = await request<Array<{ id: string; name: string; archivedAt: string | null }>>(`${base}/api/members`, context.data.context.memberId);
      if (members.status >= 400) { output(members.data, options.json); return exitFor(members.status, members.data); }
      const available = Array.isArray(members.data) ? members.data.filter((entry) => !entry.archivedAt) : [];
      if (!options.memberId) {
        output({ selectedMemberId: saved.memberId ?? context.data.context?.memberId ?? null, members: available, next: "Rode homie auth --member-id <id> para selecionar o morador desta instalação." }, options.json);
        return EXIT.ok;
      }
      if (!available.some((entry) => entry.id === options.memberId)) {
        output({ error: "member_not_found", message: "Informe o ID de um morador ativo listado por homie auth." }, options.json);
        return EXIT.actor;
      }
      const directory = configDir();
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "homie.json"), JSON.stringify({ memberId: options.memberId }, null, 2), { encoding: "utf8", mode: 0o600 });
      output({ authenticated: true, memberId: options.memberId, message: "Morador selecionado. O CLI enviará esse ID ao host local em cada operação." }, options.json);
      return EXIT.ok;
    } catch (error) { return offline(options.json, error instanceof Error ? error.message : String(error)); }
  }

  const group = args[0];
  const operation = args[1];
  if (!operation || !GROUP_ALIASES[group]) {
    printHelp(group);
    return EXIT.usage;
  }
  const action = actionFor(group, operation);
  if (!action) {
    process.stderr.write(`Operação desconhecida: homie ${group} ${operation}. Use homie help ${group}.\n`);
    return EXIT.usage;
  }
  if (action.writes && !options.idempotencyKey) {
    process.stderr.write("Operações que alteram dados exigem --idempotency-key. Reuse a mesma chave ao repetir uma solicitação de resultado incerto.\n");
    return EXIT.usage;
  }
  if (!memberId) {
    try {
      const context = await request<{ setupRequired?: boolean; context?: { memberId: string } }>(`${base}/api/local-context`);
      if (context.status >= 400 || context.data.setupRequired || !context.data.context) {
        output({ error: "setup_required", message: "Configure a casa antes de executar operações pela CLI." }, options.json);
        return EXIT.domain;
      }
      memberId = context.data.context.memberId;
    } catch (error) { return offline(options.json, error instanceof Error ? error.message : String(error)); }
  }
  const inputValue = options.data && typeof options.data === "object" && !Array.isArray(options.data) ? options.data as Record<string, unknown> : {};
  const idempotencyKey = options.idempotencyKey ?? `homie:${randomUUID()}`;
  const rawInput = withActionIdempotency(action.name, inputValue, idempotencyKey);
  const parsed = action.input.safeParse(rawInput);
  if (!parsed.success) {
    output({ error: "invalid_arguments", action: action.name, message: "Os argumentos não correspondem ao schema tipado da operação.", issues: parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })) }, options.json);
    return EXIT.usage;
  }
  try {
    const result = await request(`${base}/api/ai/actions`, memberId, {
      method: "POST", body: { name: action.name, input: parsed.data, idempotencyKey },
    });
    if (result.status >= 400) {
      output(result.data, options.json);
      return exitFor(result.status, result.data);
    }
    const payload = result.data as { replayed?: boolean; result?: unknown };
    output(options.json ? { ...payload, idempotencyKey } : `${payload.replayed ? "Resultado repetido" : "Concluído"} · ${action.description}\nChave de repetição: ${idempotencyKey}\n${JSON.stringify(payload.result, null, 2)}`, options.json);
    return EXIT.ok;
  } catch (error) { return offline(options.json, error instanceof Error ? error.message : String(error)); }
}

void run().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
  process.stderr.write(`homie falhou: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = EXIT.server;
});
