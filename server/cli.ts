import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readInstalledPackageVersion } from "./package-version.js";
import { HOME_ACTIONS, withActionIdempotency } from "./ai/actions.js";
import { z } from "zod";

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
  if (url.protocol !== "http:" || !isLoopbackHost(url.hostname)) throw new Error("homie aceita apenas o host Homie local.");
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
  if ((group === "consultas" || group === "estoque") && ["buscar", "search", "records.search"].includes(operation)) return HOME_ACTIONS.find(entry => entry.name === "records.search");
  if (group === "consultas" && ["obter", "get", "records.get"].includes(operation)) return HOME_ACTIONS.find(entry => entry.name === "records.get");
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
  if (name === "records.search") return "buscar";
  if ((group === "consultas" || group === "estoque") && name === "records.search") return "buscar";
  if (group === "consultas" && name === "records.get") return "obter";
  if (group === "estoque" || group === "compras") return name.replace(/^pantry\./, "");
  if (group === "faltas") return name.replace(/^pantry\.shortages\./, "");
  if (group === "tarefas") return name.replace(/^tasks\./, "");
  if (group === "agenda") return name.replace(/^agenda\./, "");
  if (group === "contas" || group === "despesas") return name.replace(/^finance\./, "");
  return name;
}
function groupActions(group: string) {
  return HOME_ACTIONS.filter((entry) => entry.group === group ||
    (group === "estoque" && entry.name === "records.search") ||
    (group === "despesas" && (entry.name.startsWith("finance.charges.") || entry.name.startsWith("finance.cash-entries."))));
}
function printHelp(group?: string, selectedOperation?: string): void {
  if (group && GROUP_ALIASES[group]) {
    process.stdout.write(`homie ${group} <operacao> [flags tipadas] [--data/--data-file/--data-base64 JSON] [--idempotency-key CHAVE] [--json]\n\n`);
    const entries = groupActions(group).filter(entry => !selectedOperation || actionOperation(group, entry.name) === selectedOperation || ["buscar", "search", "records.search"].includes(selectedOperation) && entry.name === "records.search" || ["obter", "get", "records.get"].includes(selectedOperation) && entry.name === "records.get");
    for (const entry of entries) {
      const op = actionOperation(group, entry.name);
      const schema = z.toJSONSchema(entry.input, { target: "draft-7" }) as { properties?: Record<string, { type?: string }>; required?: string[] };
      const fields = Object.entries(schema.properties ?? {}).filter(([key]) => key !== "idempotencyKey");
      const required = (schema.required ?? []).filter(key => key !== "idempotencyKey");
      process.stdout.write(`  ${op} - ${entry.description}\n`);
      process.stdout.write(`    Required: ${required.length ? required.join(", ") : "none"}; arguments: ${fields.map(([key, item]) => `${key}${item.type ? `:${item.type}` : ""}`).join(", ") || "none"}\n`);
      process.stdout.write(`    Example: homie ${group} ${op}${required[0] ? ` --${required[0]} <value>` : ""}${entry.writes ? " --idempotency-key exemplo-123" : ""}\n`);
    }
    process.stdout.write("\nAliases: homie consultas buscar <texto>; homie estoque buscar <texto>. Flags: --nome/--busca --tipo --etiqueta --responsavel-id --status --de --ate --pagina --limite --id.\n");
    if (group === "cadastros") process.stdout.write("catalog.create/update exige --idempotency-key; archived:true arquiva e archived:false restaura das selecoes, preservando referencias.\n");
    return;
  }
  if (group === "mcp") { process.stdout.write("MCP: homie mcp serve [--member-id ID] inicia o transporte stdio; homie mcp doctor verifica a API local e o morador. Em clientes MCP no Windows, use command=cmd.exe e args=[/d,/c,homie.cmd,mcp,serve,--member-id,ID] (homie.cmd deve estar no Path). O perfil do cliente nao e alterado.\n"); return; }
  process.stdout.write("Homie - CLI local\n\nUso: homie <grupo> <operacao> [flags tipadas] [--data/--data-file/--data-base64 JSON] [opcoes]\n");
  process.stdout.write("homie status | homie auth [--member-id ID] | homie mcp serve|doctor | homie --version | homie help [grupo] [operacao]\n\n");
  process.stdout.write(`Grupos: ${GROUPS.join(", ")}\nExemplos: homie consultas buscar arroz --tipo item --pagina 1 --limite 20; homie estoque buscar arroz; homie compras shopping.create --busca Leite --idempotency-key leite-2026-12-02\n`);
  process.stdout.write("CSV: acrescente --csv para stdout ou --output caminho.csv. Dados: --data '<JSON>', --data-base64 BASE64, --data-file arquivo.json ou --data-file - (stdin UTF-8).\n");
  process.stdout.write("Exit codes: 0 sucesso, 2 uso/argumentos, 3 host offline, 4 morador/autorizacao, 5 regra de dominio, 6 erro do host.\n");
}
async function parseOptions(args: string[], group = "", operation = ""): Promise<{ data?: unknown; memberId?: string; idempotencyKey?: string; json: boolean; output?: string; csv: boolean; values: Record<string, unknown>; positional: string[] }> {
  const result = { json: false, csv: false, values: {} as Record<string, unknown>, positional: [] as string[], data: undefined as unknown, memberId: undefined as string | undefined, idempotencyKey: undefined as string | undefined, output: undefined as string | undefined };
  const action = actionFor(group, operation);
  const schema = action ? z.toJSONSchema(action.input, { target: "draft-7" }) as { properties?: Record<string, unknown>; oneOf?: Array<{ properties?: Record<string, unknown> }>; anyOf?: Array<{ properties?: Record<string, unknown> }> } : undefined;
  const properties = Object.assign({}, schema?.properties, ...(schema?.oneOf ?? []).map(option => option.properties ?? {}), ...(schema?.anyOf ?? []).map(option => option.properties ?? {}));
  const typeOf = (value: unknown): string | undefined => {
    if (!value || typeof value !== "object") return undefined;
    const object = value as Record<string, unknown>;
    if (typeof object.type === "string") return object.type;
    if (Array.isArray(object.type)) return object.type.find(item => typeof item === "string" && item !== "null") as string | undefined;
    for (const key of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(object[key])) {
      for (const child of object[key] as unknown[]) { const found = typeOf(child); if (found) return found; }
    }
    return undefined;
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--json") { result.json = true; continue; }
    if (flag === "--csv") { result.csv = true; continue; }
    if (flag === "--data" || flag === "--data-base64" || flag === "--data-file") {
      const raw = args[++index]; if (!raw) throw new Error(`${flag} exige dados.`);
      try {
        if (flag === "--data-file") {
          const content = raw === "-" ? await new Promise<string>((resolve, reject) => { let input = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", chunk => input += chunk); process.stdin.on("end", () => resolve(input)); process.stdin.on("error", reject); }) : await readFile(raw, "utf8");
          result.data = JSON.parse(content) as unknown;
        } else if (flag === "--data-base64") {
          const bytes = Buffer.from(raw, "base64"); if (!raw || bytes.toString("base64") !== raw) throw new Error("invalid base64");
          result.data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
        } else result.data = JSON.parse(raw) as unknown;
      } catch { throw new Error(`${flag} precisa conter JSON UTF-8 valido.`); }
      continue;
    }
    if (flag === "--member-id") { result.memberId = args[++index]; if (!result.memberId) throw new Error("--member-id exige um ID."); continue; }
    if (flag === "--output") { result.output = args[++index]; if (!result.output) throw new Error("--output exige caminho."); continue; }
    if (flag === "--idempotency-key") { result.idempotencyKey = args[++index]; if (!result.idempotencyKey || result.idempotencyKey.length < 8 || result.idempotencyKey.length > 100) throw new Error("--idempotency-key precisa ter entre 8 e 100 caracteres."); continue; }
    if (flag.startsWith("--")) {
      const searchAction = action?.name === "records.search";
      const aliases: Record<string, string[]> = {
        "--nome": searchAction ? ["query"] : group === "tarefas" ? ["title", "name"] : ["name", "title"],
        "--busca": ["query", "description"], "--tipo": ["kind", "type"], "--etiqueta": ["tag"],
        "--responsavel-id": searchAction ? ["memberId"] : ["assignedMemberId", "memberId"],
        "--status": ["status"], "--de": ["from"], "--ate": ["to"], "--pagina": ["page"], "--limite": ["pageSize"], "--id": ["id"],
      };
      const explicitName = flag.slice(2).replace(/-([a-z])/g, (_all, letter: string) => letter.toUpperCase());
      const field = aliases[flag]?.find(candidate => Object.hasOwn(properties, candidate)) ?? (Object.hasOwn(properties, explicitName) ? explicitName : undefined);
      const raw = args[++index];
      if (!raw || raw.startsWith("--")) throw new Error(`${flag} exige um valor.`);
      if (!field) throw new Error(`${flag} nao corresponde a um argumento de ${action?.name ?? `${group} ${operation}`}. Consulte homie help ${group} ${operation}.`);
      const type = typeOf(properties[field]);
      if (type === "boolean") {
        if (!["true", "false"].includes(raw.toLowerCase())) throw new Error(`${flag} espera true ou false.`);
        result.values[field] = raw.toLowerCase() === "true";
      } else if (type === "number" || type === "integer") {
        const number = Number(raw);
        if (!Number.isFinite(number) || type === "integer" && !Number.isInteger(number)) throw new Error(`${flag} espera um valor ${type === "integer" ? "inteiro" : "numerico"}.`);
        result.values[field] = number;
      } else result.values[field] = raw;
      continue;
    }
    result.positional.push(flag);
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
    ? { connected: false, state: "offline", expectedUrl: process.env.OURHOME_API_URL ?? "http://127.0.0.1:3031", action: "Abra homie.exe e tente novamente.", detail }
    : `Homie está desligado ou não responde. Abra homie.exe e tente novamente. ${detail ?? "Host esperado em 127.0.0.1:3031."}`,
  json);
  return EXIT.offline;
}

async function run(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") { printHelp(); return EXIT.ok; }
  if (args[0] === "help" || args[0] === "--help") { printHelp(args[1], args[2]); return EXIT.ok; }
  if (args[1] === "--help" || args[1] === "-h") { printHelp(args[0], args[2]); return EXIT.ok; }
  let options: Awaited<ReturnType<typeof parseOptions>>;
  try { options = await parseOptions(args.slice(args[0] === "status" || args[0] === "auth" || args[0] === "mcp" ? 1 : 2), args[0], args[1] ?? ""); }
  catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return EXIT.usage; }
  if (args[0] === "--version" || args[0] === "-V") { process.stdout.write(`${readInstalledPackageVersion(import.meta.url)}\n`); return EXIT.ok; }
  const base = await baseUrl();
  if (args[0] === "mcp") {
    const command = args[1];
    if (command === "doctor" || command === "serve") {
      try {
        const context = await request<{ setupRequired?: boolean; context?: { memberId?: string } }>(`${base}/api/local-context`);
        if (context.status >= 400) { output(context.data, options.json); return exitFor(context.status, context.data); }
        if (context.data.setupRequired || !context.data.context?.memberId) {
          output({ connected: true, setupRequired: true, configure: "Configure a casa no Homie antes de usar MCP." }, options.json);
          return EXIT.domain;
        }
        const members = await request<Array<{ id: string; name: string; archivedAt: string | null }>>(`${base}/api/members`, context.data.context.memberId);
        if (members.status >= 400) { output(members.data, options.json); return exitFor(members.status, members.data); }
        const active = Array.isArray(members.data) ? members.data.filter(entry => !entry.archivedAt) : [];
        const configuredId = options.memberId ?? (await readConfig()).memberId;
        const selected = active.find(entry => entry.id === configuredId);
        if (command === "doctor") {
          output({ connected: true, selectedMember: selected ?? null, selectionRequired: !selected, configure: "homie auth --member-id <id> ou homie mcp serve --member-id <id>", activeMembers: active }, options.json);
          return selected ? EXIT.ok : EXIT.actor;
        }
        if (!configuredId) { process.stderr.write("Selecione um morador com homie auth ou use --member-id ID.\n"); return EXIT.actor; }
        if (!selected) { process.stderr.write("O morador selecionado nao esta ativo. Rode homie auth e escolha um morador ativo.\n"); return EXIT.actor; }
        const script = fileURLToPath(new URL("./ai/mcp-stdio.js", import.meta.url));
        const child = spawn(process.execPath, [script], { stdio: "inherit", env: { ...process.env, OURHOME_MEMBER_ID: configuredId }, windowsHide: true });
        return await new Promise<number>(resolve => child.on("exit", code => resolve(code ?? EXIT.server)));
      } catch (error) { return offline(options.json, error instanceof Error ? error.message : String(error)); }
    }
    printHelp("mcp"); return EXIT.usage;
  }
  if (args[0] === "status") {
    try {
      const response = await request<{ setupRequired: boolean; context: Record<string, unknown> | null }>(`${base}/api/local-context`);
      if (response.status >= 400) { output(response.data, options.json); return exitFor(response.status, response.data); }
      const state = { connected: true, state: response.data.setupRequired ? "setup_required" : "connected", url: base, context: response.data.context, next: response.data.setupRequired ? "Configure a casa pela interface do Homie." : "Use homie help para listar operações." };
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
        output({ error: "setup_required", message: "Configure a casa pela interface do Homie antes de selecionar um morador." }, options.json);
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
  const inputValue: Record<string, unknown> = { ...(options.data && typeof options.data === "object" && !Array.isArray(options.data) ? options.data as Record<string, unknown> : {}), ...options.values };
  if (options.positional.length) {
    if (action.name === "records.search") inputValue.query ??= options.positional.join(" ");
    else if (operation.endsWith("create")) inputValue.description ??= options.positional.join(" ");
  }
  if (group === "estoque" && action.name === "records.search") { inputValue.kind ??= "item"; }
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
    if (options.csv || options.output) {
      const value = payload.result;
      if (typeof value === "string") {
        if (options.output) await writeFile(options.output, value, "utf8"); else process.stdout.write(value);
        return EXIT.ok;
      }
      const nestedRows = value && typeof value === "object" ? Object.values(value as Record<string, unknown>).find(Array.isArray) as unknown[] | undefined : undefined;
      const rows = Array.isArray(value) ? value : nestedRows ?? (value && typeof value === "object" ? [value] : []);
      const headers = [...new Set(rows.flatMap(row => row && typeof row === "object" ? Object.keys(row) : ["value"]))];
      if (!headers.length && action.name === "records.search") headers.push("id", "kind", "title", "status", "date", "memberId");
      const cell = (item: unknown) => `"${String(item == null ? "" : typeof item === "object" ? JSON.stringify(item) : item).replaceAll('"', '""')}"`;
      const csv = `${headers.map(cell).join(",")}\r\n${rows.map(row => headers.map(key => cell(row && typeof row === "object" ? (row as Record<string, unknown>)[key] : row)).join(",")).join("\r\n")}${rows.length ? "\r\n" : ""}`;
      if (options.output) await writeFile(options.output, csv, "utf8"); else process.stdout.write(csv);
    } else output(options.json ? { ...payload, idempotencyKey } : `${payload.replayed ? "Resultado repetido" : "Concluido"} - ${action.description}\nChave de repeticao: ${idempotencyKey}\n${JSON.stringify(payload.result, null, 2)}`, options.json);
    return EXIT.ok;
  } catch (error) { return offline(options.json, error instanceof Error ? error.message : String(error)); }
}

void run().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
  process.stderr.write(`homie falhou: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = EXIT.server;
});
