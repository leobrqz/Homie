import { createServer as createNetServer } from "node:net";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = resolve(process.cwd());
process.env.OURHOME_CODEX_DEBUG = "1";
const root = await mkdtemp(join(resolve(tmpdir()), "OurHome Codex runtime integration "));
const aiChatRoot = join(root, "ai-chat");
const databasePath = join(root, "ourhome.sqlite");
const sqliteHome = join(aiChatRoot, "codex-home", "sqlite");
const mcpServerPath = resolve(repoRoot, "dist", "server", "ai", "mcp-stdio.js");
const { ensureAiChatRoot } = await import(pathToFileURL(resolve(repoRoot, "server", "ai", "workspace.ts")).href);
const { createCodexChatRuntime } = await import(pathToFileURL(resolve(repoRoot, "server", "ai", "codex-runtime.ts")).href);
const { buildApp } = await import(pathToFileURL(resolve(repoRoot, "server", "app.ts")).href);
const { openDatabase } = await import(pathToFileURL(resolve(repoRoot, "server", "core", "db.ts")).href);
const userConfigPath = join(resolve(process.env.CODEX_HOME ?? join(homedir(), ".codex")), "config.toml");
const userConfigHashBefore = await readFile(userConfigPath).then(value => createHash("sha256").update(value).digest("hex")).catch(() => null);

let runtime;
let app;
let db;
const evidence = { result: "failed", appServerVersion: "codex-cli 0.172.0", model: "gpt-6-luna", effort: "max", turns: [] };

async function freePort() {
  const server = createNetServer();
  await new Promise((resolveListen, rejectListen) => server.once("error", rejectListen).listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Não foi possível reservar a porta de teste.");
  await new Promise((resolveClose, rejectClose) => server.close(error => error ? rejectClose(error) : resolveClose()));
  return address.port;
}

async function startHost(port) {
  runtime = createCodexChatRuntime({ aiChatRoot, sqliteHome, apiUrl: `http://127.0.0.1:${port}`, nodeExecutable: process.execPath, mcpServerPath });
  app = buildApp({ database: db, host: "127.0.0.1", aiChat: runtime });
  await app.listen({ host: "127.0.0.1", port });
  return `http://127.0.0.1:${port}`;
}

async function closeHost() {
  if (app) { await app.close(); app = undefined; }
  if (runtime) { await runtime.close(); runtime = undefined; }
}

async function json(base, path, { method = "GET", memberId, body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(memberId ? { "x-ourhome-member-id": memberId } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${method} ${path} falhou com HTTP ${response.status}: ${JSON.stringify(result.error ?? result)}`);
  return result;
}

let testError;
try {
  await ensureAiChatRoot(root);
  await mkdir(sqliteHome, { recursive: true });
  db = openDatabase(databasePath);
  let base = await startHost(await freePort());
  const status = await json(base, "/api/ai/chat/status");
  if (!status.available || status.model !== "gpt-6-luna" || status.effort !== "max") throw new Error(`Runtime real indisponível: ${JSON.stringify(status)}`);

  const setup = await json(base, "/api/setup", { method: "POST", body: { householdName: "Prova descartável OurHome", memberName: "Morador de teste", timezone: "America/Sao_Paulo" } });
  const memberId = setup.context.memberId;
  const units = await json(base, "/api/catalog?kind=unit", { memberId });
  const unit = units.find(entry => entry.name === "unidade" && !entry.archivedAt);
  const box = units.find(entry => entry.name === "caixa" && !entry.archivedAt);
  if (!unit || !box) throw new Error(`O setup não disponibilizou as unidades semeadas unidade e caixa: ${JSON.stringify(units.map(entry => ({ name: entry.name, archivedAt: entry.archivedAt })))}`);
  const tomato = await json(base, "/api/pantry/items", { method: "POST", memberId, body: { name: "Tomate", unitId: unit.id, tracked: true, essential: true } });
  const milk = await json(base, "/api/pantry/items", { method: "POST", memberId, body: { name: "Leite", unitId: unit.id, tracked: true, conversions: [{ unitId: box.id, factor: "12" }] } });
  await json(base, "/api/pantry/movements", { method: "POST", memberId, body: { itemId: tomato.id, kind: "in", quantity: "3", unitId: unit.id, occurredOn: new Date().toISOString().slice(0, 10) } });
  const chat = await json(base, "/api/ai/chats", { method: "POST", memberId, body: { title: "Prova de integração" } });

  const tomatoPrompt = "Acabou os tomate tudo";
  const tomatoKey = `tomato-${randomUUID()}`;
  const tomatoTurn = await json(base, `/api/ai/chats/${chat.id}/messages`, { method: "POST", memberId, body: { content: tomatoPrompt, idempotencyKey: tomatoKey } });
  const tomatoReplay = await json(base, `/api/ai/chats/${chat.id}/messages`, { method: "POST", memberId, body: { content: tomatoPrompt, idempotencyKey: tomatoKey } });
  const afterTomato = await json(base, "/api/pantry", { memberId });
  const tomatoBalance = afterTomato.items.find(item => item.id === tomato.id)?.balance;
  const tomatoShortageCount = afterTomato.shortages.filter(entry => entry.itemId === tomato.id && !entry.resolvedAt).length;
  if (tomatoTurn.assistantMessage?.status !== "completed" || tomatoReplay.replayed !== true || tomatoBalance !== "0" || tomatoShortageCount !== 1)
    throw new Error(`A frase do tomate não produziu exatamente consumo e falta persistidos: ${JSON.stringify({ tomatoBalance, tomatoShortageCount, replayed: tomatoReplay.replayed })}`);
  evidence.turns.push({ prompt: tomatoPrompt, assistantStatus: tomatoTurn.assistantMessage.status, replayed: tomatoReplay.replayed, tomatoBalance, openShortages: tomatoShortageCount });

  const milkPrompt = "Preciso comprar duas caixas de leite";
  const milkTurn = await json(base, `/api/ai/chats/${chat.id}/messages`, { method: "POST", memberId, body: { content: milkPrompt, idempotencyKey: `milk-${randomUUID()}` } });
  const afterMilk = await json(base, "/api/pantry", { memberId });
  const milkShopping = afterMilk.shopping.filter(entry => entry.itemId === milk.id && entry.status === "open");
  if (milkTurn.assistantMessage?.status !== "completed" || milkShopping.length !== 1 || milkShopping[0].quantity !== "2" || milkShopping[0].unitId !== box.id)
    throw new Error(`A frase das caixas de leite não produziu a pendência tipada esperada: ${JSON.stringify({ count: milkShopping.length, quantity: milkShopping[0]?.quantity, unitMatches: milkShopping[0]?.unitId === box.id })}`);
  evidence.turns.push({ prompt: milkPrompt, assistantStatus: milkTurn.assistantMessage.status, shoppingRows: milkShopping.length, quantity: milkShopping[0].quantity, unit: "caixa" });

  await closeHost();
  base = await startHost(await freePort());
  const reconnectTurn = await json(base, `/api/ai/chats/${chat.id}/messages`, { method: "POST", memberId, body: { content: "Confira se ainda existe uma pendência aberta para duas caixas de leite e me diga a quantidade. Não altere nada.", idempotencyKey: `reconnect-${randomUUID()}` } });
  if (reconnectTurn.assistantMessage?.status !== "completed") throw new Error("A sessão Codex não retomou a conversa após reconexão do host.");
  const messages = await json(base, `/api/ai/chats/${chat.id}/messages`, { memberId });
  const persistedRows = (await json(base, "/api/pantry", { memberId })).shopping.filter(entry => entry.itemId === milk.id && entry.status === "open");
  if (messages.length !== 6 || persistedRows.length !== 1) throw new Error(`Reconexão/repetição alterou a contagem persistida: ${JSON.stringify({ messages: messages.length, shoppingRows: persistedRows.length })}`);
  evidence.turns.push({ prompt: "reconexão após reinício do host", assistantStatus: reconnectTurn.assistantMessage.status, messageCount: messages.length, shoppingRows: persistedRows.length });
  evidence.result = "passed";
} catch (error) {
  testError = error;
  evidence.result = "failed";
  evidence.error = error instanceof Error ? error.message : String(error);
} finally {
  await closeHost().catch(() => undefined);
  db?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
const userConfigHashAfter = await readFile(userConfigPath).then(value => createHash("sha256").update(value).digest("hex")).catch(() => null);
evidence.userConfigUnchanged = userConfigHashBefore === userConfigHashAfter;
evidence.trustSource = "App Server process -c override; no config/batchWrite";
if (!evidence.userConfigUnchanged) {
  evidence.result = "failed";
  evidence.error = "O config.toml pessoal mudou durante a integração.";
  testError ??= new Error(evidence.error);
}
console.log(JSON.stringify(evidence));
if (testError) {
  console.error(testError.stack ?? String(testError));
  process.exitCode = 1;
}
