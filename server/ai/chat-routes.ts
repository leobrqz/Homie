import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";

export type AiChatRuntime = {
  status(): Promise<{ available: boolean; code?: string; message?: string; model: string; effort: string }>;
  prepareConversation(chatId: string): Promise<string>;
  sendTurn(input: { chatId: string; threadId: string | null; workspacePath: string; memberId: string; prompt: string; onDelta?: (delta: string) => void; onWriteStart?: () => void }): Promise<{ text: string; threadId: string; model: string; effort: string }>;
};

type ActiveTurn = { chatId: string; memberId: string; text: string; status: "processing" | "completed" | "failed"; writeStarted: boolean };
const activeTurns = new Map<string, ActiveTurn>();

const newChatInput = z.object({ title: z.string().trim().min(1).max(120).optional() });
const messageInput = z.object({ content: z.string().trim().min(1).max(8000), idempotencyKey: z.string().trim().min(8).max(200) });
const now = () => new Date().toISOString();

async function runtimeStatus(runtime?: AiChatRuntime) {
  if (!runtime) return { available: false, code: "portable_host_required", message: "O chat requer o host Windows portátil e o App Server oficial do Codex.", model: "gpt-6-luna", effort: "max" };
  const status = await runtime.status();
  if (status.available && (status.model !== "gpt-6-luna" || status.effort !== "max"))
    return { ...status, available: false, code: "codex_configuration_mismatch", message: "O chat está indisponível porque o Codex não confirmou GPT-6 Luna com esforço max." };
  return status;
}

type ChatRow = { id: string; household_id: string; member_id: string; title: string; codex_thread_id: string | null; workspace_path: string; created_at: string; updated_at: string; last_message_at: string | null };
function getChat(db: Database.Database, actor: { householdId: string; memberId: string }, chatId: string): ChatRow {
  const row = db.prepare("SELECT * FROM ai_chats WHERE id=? AND household_id=? AND member_id=?").get(chatId, actor.householdId, actor.memberId) as ChatRow | undefined;
  if (!row) throw new ApiError(404, "chat_not_found", "Conversa não encontrada para este morador.");
  return row;
}

export function registerAiChatRoutes(app: FastifyInstance, context: RouteContext, runtime?: AiChatRuntime): void {
  app.get("/api/ai/chat/status", async () => runtimeStatus(runtime));

  app.get("/api/ai/chats", async (request) => {
    const actor = context.requireActor(request);
    return context.db.prepare(
      "SELECT id,title,created_at createdAt,updated_at updatedAt,last_message_at lastMessageAt FROM ai_chats WHERE household_id=? AND member_id=? ORDER BY updated_at DESC,id",
    ).all(actor.householdId, actor.memberId);
  });

  app.post("/api/ai/chats", async (request, reply) => {
    const actor = context.requireActor(request);
    const input = newChatInput.safeParse(request.body ?? {});
    if (!input.success) throw new ApiError(400, "invalid_chat", "Informe um título de conversa válido.");
    if (!runtime) throw new ApiError(503, "portable_host_required", "O chat requer o host Windows portátil e o App Server oficial do Codex.");
    const status = await runtimeStatus(runtime);
    if (!status.available) throw new ApiError(503, status.code ?? "codex_unavailable", status.message ?? "O Codex não está disponível.");
    const id = randomUUID();
    const workspacePath = await runtime.prepareConversation(id);
    const at = now();
    context.db.prepare("INSERT INTO ai_chats(id,household_id,member_id,title,workspace_path,created_at,updated_at,last_message_at) VALUES(?,?,?,?,?,?,?,NULL)")
      .run(id, actor.householdId, actor.memberId, input.data.title ?? "Nova conversa", workspacePath, at, at);
    reply.code(201);
    return { id, title: input.data.title ?? "Nova conversa", createdAt: at, updatedAt: at, lastMessageAt: null, model: status.model, effort: status.effort };
  });

  app.get("/api/ai/chats/:id/messages", async (request) => {
    const actor = context.requireActor(request);
    const chatId = (request.params as { id: string }).id;
    getChat(context.db, actor, chatId);
    return context.db.prepare("SELECT id,role,content,status,created_at createdAt,CASE WHEN role='user' THEN idempotency_key ELSE NULL END idempotencyKey FROM ai_chat_messages WHERE chat_id=? ORDER BY created_at,id")
      .all(chatId);
  });

  app.get("/api/ai/chats/:id/turns/:key", async (request) => {
    const actor = context.requireActor(request);
    const { id: chatId, key } = request.params as { id: string; key: string };
    getChat(context.db, actor, chatId);
    const message = context.db.prepare("SELECT id,status,created_at createdAt FROM ai_chat_messages WHERE chat_id=? AND role='user' AND idempotency_key=?")
      .get(chatId, key) as { id: string; status: "processing" | "completed" | "failed"; createdAt: string } | undefined;
    if (!message) return { status: "pending", text: "" }; // authorized chat; POST may not have persisted its idempotency key yet
    const active = activeTurns.get(message.id);
    const assistant = message.status === "completed"
      ? context.db.prepare("SELECT content FROM ai_chat_messages WHERE in_reply_to_message_id=? AND role='assistant'").get(message.id) as { content: string } | undefined
      : undefined;
    return { status: message.status, text: active?.text ?? assistant?.content ?? "" };
  });

  app.post("/api/ai/chats/:id/messages", async (request, reply) => {
    const actor = context.requireActor(request);
    const chatId = (request.params as { id: string }).id;
    const chat = getChat(context.db, actor, chatId);
    const input = messageInput.safeParse(request.body);
    if (!input.success) throw new ApiError(400, "invalid_chat_message", "A mensagem precisa ter texto e uma chave de repetição.");
    if (!runtime) throw new ApiError(503, "portable_host_required", "O chat requer o host Windows portátil e o App Server oficial do Codex.");
    const existing = context.db.prepare("SELECT id,content,status,retry_safe retrySafe,created_at createdAt FROM ai_chat_messages WHERE chat_id=? AND role='user' AND idempotency_key=?")
      .get(chatId, input.data.idempotencyKey) as { id: string; content: string; status: string; retrySafe: number; createdAt: string } | undefined;
    if (existing) {
      if (existing.content !== input.data.content) throw new ApiError(409, "idempotency_conflict", "A chave de mensagem já foi usada com outro texto.");
      if (existing.status === "processing") throw new ApiError(409, "chat_turn_in_progress", "Esta mensagem ainda está sendo processada.");
      if (existing.status === "failed" && existing.retrySafe !== 1)
        throw new ApiError(409, "chat_retry_ambiguous", "Confira o histórico da conversa antes de tentar outra mensagem; uma ação pode já ter sido registrada.");
      if (existing.status === "completed") {
        const assistant = context.db.prepare("SELECT id,role,content,status,created_at createdAt FROM ai_chat_messages WHERE chat_id=? AND in_reply_to_message_id=?")
          .get(chatId, existing.id);
        return { replayed: true, userMessageId: existing.id, assistantMessage: assistant ?? null };
      }
    }
    const at = now(), messageId = existing?.id ?? randomUUID();
    context.db.transaction(() => {
      if (existing) {
        const changed = context.db.prepare("UPDATE ai_chat_messages SET status='processing' WHERE id=? AND status='failed' AND retry_safe=1").run(messageId).changes;
        if (changed !== 1) throw new ApiError(409, "chat_retry_ambiguous", "Confira o histórico antes de tentar novamente.");
      }
      else
        context.db.prepare("INSERT INTO ai_chat_messages(id,chat_id,role,content,status,idempotency_key,created_at,retry_safe) VALUES(?,?,'user',?,'processing',?,?,1)")
          .run(messageId, chatId, input.data.content, input.data.idempotencyKey, at);
      context.db.prepare("UPDATE ai_chats SET updated_at=?,last_message_at=? WHERE id=?")
        .run(at, at, chatId);
    }).immediate();

    const turn: ActiveTurn = { chatId, memberId: actor.memberId, text: "", status: "processing", writeStarted: false };
    activeTurns.set(messageId, turn);

    try {
      const result = await runtime.sendTurn({
        chatId,
        threadId: chat.codex_thread_id,
        workspacePath: chat.workspace_path,
        memberId: actor.memberId,
        prompt: input.data.content,
        onDelta: delta => { turn.text += delta; },
        onWriteStart: () => {
          turn.writeStarted = true;
          context.db.prepare("UPDATE ai_chat_messages SET retry_safe=0 WHERE id=? AND status='processing'").run(messageId);
        },
      });
      const answerAt = now(), answerId = randomUUID();
      context.db.transaction(() => {
        context.db.prepare("UPDATE ai_chats SET codex_thread_id=?,title=CASE WHEN title='Nova conversa' THEN ? ELSE title END,updated_at=?,last_message_at=? WHERE id=?")
          .run(result.threadId, input.data.content.slice(0, 80), answerAt, answerAt, chatId);
        context.db.prepare("UPDATE ai_chat_messages SET status='completed' WHERE id=?").run(messageId);
        context.db.prepare("INSERT INTO ai_chat_messages(id,chat_id,role,content,status,in_reply_to_message_id,created_at) VALUES(?,?,'assistant',?,'completed',?,?)")
          .run(answerId, chatId, result.text, messageId, answerAt);
      }).immediate();
      turn.status = "completed";
      turn.text = result.text;
      reply.code(201);
      return { replayed: false, userMessageId: messageId, assistantMessage: { id: answerId, role: "assistant", content: result.text, status: "completed", createdAt: answerAt }, model: result.model, effort: result.effort };
    } catch (error) {
      turn.status = "failed";
      context.db.prepare("UPDATE ai_chat_messages SET status='failed' WHERE id=? AND status='processing'").run(messageId);
      const failure = error as { code?: unknown; retryAt?: unknown } | null;
      const errorMessage = error instanceof Error ? error.message : "";
      const knownCode = typeof failure?.code === "string" && ["codex_usage_limit", "codex_login_required", "codex_connection_failed", "codex_execution_failed"].includes(failure.code)
        ? failure.code
        : /login|account|auth/i.test(errorMessage) ? "codex_login_required"
          : /timeout|connect|network/i.test(errorMessage) ? "codex_connection_failed" : "codex_execution_failed";
      const safeCode = turn.writeStarted ? "chat_retry_ambiguous" : knownCode;
      const retryAt = knownCode === "codex_usage_limit" && typeof failure?.retryAt === "string" && Number.isFinite(Date.parse(failure.retryAt))
        ? new Date(failure.retryAt).toISOString() : undefined;
      return reply.code(503).send({ error: { code: safeCode, message: safeCode === "chat_retry_ambiguous" ? "Confira o histórico antes de reenviar; uma ação pode já ter sido registrada." : "O Codex não concluiu a resposta.", ...(safeCode === "chat_retry_ambiguous" ? { causeCode: knownCode } : {}), ...(retryAt ? { retryAt } : {}) } });
    } finally {
      activeTurns.delete(messageId);
    }
  });
}
