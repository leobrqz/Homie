import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import multipart from "@fastify/multipart";
import type Database from "better-sqlite3";
import { z } from "zod";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import { ChatAudioError, isChatAudioTranscriptionAvailable, transcribeChatAudio } from "./chat-audio.js";

export type AiChatRuntime = {
  status(): Promise<{ available: boolean; code?: string; message?: string; model: string; effort: string; nativeAudio?: boolean }>;
  prepareConversation(chatId: string): Promise<string>;
  sendTurn(input: { chatId: string; threadId: string | null; workspacePath: string; memberId: string; prompt: string; attachments?: Array<{ mimeType: string; dataUrl: string }>; onDelta?: (delta: string) => void; onWriteStart?: () => void }): Promise<{ text: string; threadId: string; model: string; effort: string }>;
};

type ChatAttachment = { id: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; content: Buffer; dataUrl: string };
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 5;
const acceptedMime = new Set(["image/jpeg", "image/png", "image/webp", "audio/wav", "audio/mpeg", "audio/mp4", "audio/webm", "audio/ogg"]);
const uploadBodyLimit = MAX_TOTAL_BYTES + 128 * 1024;
const messageInput = z.object({ content: z.string().trim().min(1).max(8000), idempotencyKey: z.string().trim().min(8).max(200) });

function detectAttachmentMime(bytes: Buffer): string | null {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString("ascii",12,16)==="IHDR") return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP") return "image/webp";
  if (bytes.length >= 3 && bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff && bytes.at(-2)===0xff && bytes.at(-1)===0xd9) return "image/jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WAVE") return "audio/wav";
  if (bytes.length >= 3 && bytes.toString("ascii",0,3)==="ID3" || bytes.length >= 2 && bytes[0]===0xff && (bytes[1]&0xe0)===0xe0) return "audio/mpeg";
  if (bytes.length >= 12 && bytes.toString("ascii",4,8)==="ftyp") return "audio/mp4";
  if (bytes.length >= 4 && bytes.toString("ascii",0,4)==="OggS") return "audio/ogg";
  if (bytes.length >= 4 && bytes.toString("hex",0,4)==="1a45dfa3") return "audio/webm";
  return null;
}
function cleanFileName(name: string): string {
  const leaf = (name.replace(/\\/g,"/").split("/").at(-1) ?? "anexo").normalize("NFKC");
  return Array.from(leaf).filter(character => { const code = character.codePointAt(0) ?? 0; return code >= 32 && code !== 127; }).join("").trim().slice(0,180) || "anexo";
}
async function readMessageInput(request: FastifyRequest): Promise<{ content: string; idempotencyKey: string; attachments: ChatAttachment[] }> {
  if (!request.isMultipart()) {
    const parsed = messageInput.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400,"invalid_chat_message","Informe texto e uma chave de repetição válidos.");
    return { ...parsed.data, attachments: [] };
  }
  const fields: Record<string,string> = {};
  const attachments: ChatAttachment[] = [];
  let total = 0;
  try {
    for await (const part of request.parts({ limits: { files: MAX_FILES, fields: 2, parts: MAX_FILES + 2, fileSize: MAX_TOTAL_BYTES } })) {
      if (part.type === "field") {
        if ((part.fieldname !== "content" && part.fieldname !== "idempotencyKey") || fields[part.fieldname] !== undefined || typeof part.value !== "string") throw new Error("fields");
        fields[part.fieldname] = part.value;
      } else {
        const bytes = await part.toBuffer();
        total += bytes.length;
        const mime = detectAttachmentMime(bytes);
        const rawDeclared = part.mimetype.toLowerCase().split(";",1)[0].trim();
        const aliases: Record<string,string> = { "image/jpg":"image/jpeg", "audio/x-wav":"audio/wav", "audio/wave":"audio/wav", "audio/mp3":"audio/mpeg", "audio/x-m4a":"audio/mp4", "audio/m4a":"audio/mp4", "audio/x-ogg":"audio/ogg" };
        const declared = aliases[rawDeclared] ?? rawDeclared;
        const genericType = declared === "" || declared === "application/octet-stream";
        if (total > MAX_TOTAL_BYTES || !bytes.length || !mime || !acceptedMime.has(mime) || (!genericType && mime !== declared)) throw new Error("file");
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        attachments.push({ id: randomUUID(), fileName: cleanFileName(part.filename), mimeType: mime, sizeBytes: bytes.length, sha256, content: bytes, dataUrl: `data:${mime};base64,${bytes.toString("base64")}` });
      }
    }
  } catch { throw new ApiError(400,"invalid_chat_attachment","Confira os anexos. Envie até 5 arquivos válidos, totalizando no máximo 20 MiB."); }
  const parsed = z.object({ content: z.string().trim().max(8000), idempotencyKey: z.string().trim().min(8).max(200) }).safeParse(fields);
  if (!parsed.success || (!parsed.data.content && attachments.length === 0)) throw new ApiError(400,"invalid_chat_message","Informe texto ou pelo menos um anexo, além da chave de repetição.");
  return { ...parsed.data, attachments };
}

type ActiveTurn = { chatId: string; memberId: string; text: string; status: "processing" | "completed" | "failed"; writeStarted: boolean };
const activeTurns = new Map<string, ActiveTurn>();

const newChatInput = z.object({ title: z.string().trim().min(1).max(120).optional() });
const now = () => new Date().toISOString();

async function runtimeStatus(runtime?: AiChatRuntime) {
  if (!runtime) return { available: false, code: "portable_host_required", message: "O chat requer o host Windows portátil e o App Server oficial do Codex.", model: "gpt-6-luna", effort: "max" };
  const status = await runtime.status();
  if (status.available && (status.model !== "gpt-6-luna" || status.effort !== "max"))
    return { ...status, available: false, code: "codex_configuration_mismatch", message: "O chat está indisponível porque o Codex não confirmou GPT-6 Luna com esforço max." };
  return status;
}

type ChatRow = { id: string; household_id: string; member_id: string; title: string; codex_thread_id: string | null; workspace_path: string; created_at: string; updated_at: string; last_message_at: string | null };
type ChatAssistantMessage = { id: string; role: string; content: string; status: string; createdAt: string };
function getUserAttachments(db: Database.Database, messageId: string) {
  return db.prepare("SELECT id,file_name fileName,mime_type mimeType,size_bytes sizeBytes FROM ai_chat_attachments WHERE message_id=? ORDER BY position").all(messageId);
}
function getAssistantMessage(db: Database.Database, chatId: string, messageId: string): ChatAssistantMessage | undefined {
  return db.prepare("SELECT id,role,content,status,created_at createdAt FROM ai_chat_messages WHERE chat_id=? AND in_reply_to_message_id=? AND role='assistant'")
    .get(chatId, messageId) as ChatAssistantMessage | undefined;
}
function getCompletedTurnResult(db: Database.Database, chatId: string, messageId: string) {
  return { userMessageId: messageId, userAttachments: getUserAttachments(db, messageId), assistantMessage: getAssistantMessage(db, chatId, messageId) ?? null };
}
function getChat(db: Database.Database, actor: { householdId: string; memberId: string }, chatId: string): ChatRow {
  const row = db.prepare("SELECT * FROM ai_chats WHERE id=? AND household_id=? AND member_id=?").get(chatId, actor.householdId, actor.memberId) as ChatRow | undefined;
  if (!row) throw new ApiError(404, "chat_not_found", "Conversa não encontrada para este morador.");
  return row;
}

export function registerAiChatRoutes(app: FastifyInstance, context: RouteContext, runtime?: AiChatRuntime): void {
  app.register(async (routes) => {
  await routes.register(multipart, { limits: { fileSize: MAX_TOTAL_BYTES, files: MAX_FILES, fields: 2, parts: MAX_FILES + 2 } });
  routes.get("/api/ai/chat/status", async () => {
    const status = await runtimeStatus(runtime);
    return { ...status, audioAvailable: status.available && (status.nativeAudio === true || isChatAudioTranscriptionAvailable()) };
  });

  routes.get("/api/ai/chats", async (request) => {
    const actor = context.requireActor(request);
    return context.db.prepare(
      "SELECT id,title,created_at createdAt,updated_at updatedAt,last_message_at lastMessageAt FROM ai_chats WHERE household_id=? AND member_id=? ORDER BY updated_at DESC,id",
    ).all(actor.householdId, actor.memberId);
  });

  routes.post("/api/ai/chats", async (request, reply) => {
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

  routes.get("/api/ai/chats/:id/messages", async (request, reply) => {
    const actor = context.requireActor(request);
    reply.header("Cache-Control", "private, no-store");
    const chatId = (request.params as { id: string }).id;
    getChat(context.db, actor, chatId);
    const rows = context.db.prepare("SELECT id,role,content,status,created_at createdAt,CASE WHEN role='user' THEN idempotency_key ELSE NULL END idempotencyKey FROM ai_chat_messages WHERE chat_id=? ORDER BY created_at,id").all(chatId) as Array<Record<string, unknown> & { id: string }>;
    const attachmentQuery = context.db.prepare("SELECT id,file_name fileName,mime_type mimeType,size_bytes sizeBytes FROM ai_chat_attachments WHERE message_id=? ORDER BY position");
    return rows.map(row => ({ ...row, attachments: attachmentQuery.all(row.id) }));
  });

  routes.get("/api/ai/chats/:id/attachments/:attachmentId", async (request, reply) => {
    const actor = context.requireActor(request);
    const { id: chatId, attachmentId } = request.params as { id: string; attachmentId: string };
    getChat(context.db, actor, chatId);
    const file = context.db.prepare("SELECT a.file_name fileName,a.mime_type mimeType,a.content FROM ai_chat_attachments a JOIN ai_chat_messages m ON m.id=a.message_id WHERE a.id=? AND m.chat_id=? AND m.role='user'").get(attachmentId, chatId) as { fileName: string; mimeType: string; content: Buffer } | undefined;
    if (!file) throw new ApiError(404,"chat_attachment_not_found","Anexo não encontrado nesta conversa.");
    reply.header("Content-Type",file.mimeType).header("Content-Disposition",`inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`).header("X-Content-Type-Options","nosniff");
    return reply.send(file.content);
  });

  routes.get("/api/ai/chats/:id/turns/:key", async (request, reply) => {
    const actor = context.requireActor(request);
    reply.header("Cache-Control", "private, no-store");
    const { id: chatId, key } = request.params as { id: string; key: string };
    getChat(context.db, actor, chatId);
    const message = context.db.prepare("SELECT id,status,retry_safe retrySafe,created_at createdAt FROM ai_chat_messages WHERE chat_id=? AND role='user' AND idempotency_key=?")
      .get(chatId, key) as { id: string; status: "processing" | "completed" | "failed"; retrySafe: number; createdAt: string } | undefined;
    if (!message) return { status: "pending", text: "" }; // authorized chat; POST may not have persisted its idempotency key yet
    const active = activeTurns.get(message.id);
    const result = message.status === "completed" ? getCompletedTurnResult(context.db, chatId, message.id) : undefined;
    return { status: message.status, text: active?.text ?? result?.assistantMessage?.content ?? "", ...(result ? { result } : {}), ...(message.status === "failed" ? { retrySafe: message.retrySafe === 1 } : {}) };
  });

  routes.post("/api/ai/chats/:id/messages", { bodyLimit: uploadBodyLimit }, async (request, reply) => {
    const actor = context.requireActor(request);
    const chatId = (request.params as { id: string }).id;
    const chat = getChat(context.db, actor, chatId);
    const input = await readMessageInput(request);
    if (!runtime) throw new ApiError(503, "portable_host_required", "O chat requer o host Windows portátil e o App Server oficial do Codex.");
    const fingerprint = createHash("sha256").update(JSON.stringify({ content: input.content, attachments: input.attachments.map(file => ({ sha256: file.sha256, mimeType: file.mimeType, fileName: file.fileName })) })).digest("hex");
    const existing = context.db.prepare("SELECT id,content,status,retry_safe retrySafe,created_at createdAt,attachment_fingerprint attachmentFingerprint FROM ai_chat_messages WHERE chat_id=? AND role='user' AND idempotency_key=?")
      .get(chatId, input.idempotencyKey) as { id: string; content: string; status: string; retrySafe: number; createdAt: string; attachmentFingerprint: string | null } | undefined;
    if (existing) {
      if (existing.content !== input.content || (existing.attachmentFingerprint !== null && existing.attachmentFingerprint !== fingerprint) || (input.attachments.length > 0 && existing.attachmentFingerprint === null)) throw new ApiError(409, "idempotency_conflict", "A chave já foi usada com outro conteúdo ou anexos.");
      if (existing.status === "processing") throw new ApiError(409, "chat_turn_in_progress", "Esta mensagem ainda está sendo processada.");
      if (existing.status === "failed" && existing.retrySafe !== 1)
        throw new ApiError(409, "chat_retry_ambiguous", "Confira o histórico da conversa antes de tentar outra mensagem; uma ação pode já ter sido registrada.");
      if (existing.status === "completed") {
        return { replayed: true, ...getCompletedTurnResult(context.db, chatId, existing.id) };
      }
    }
    let prompt = input.content;
    let useNativeAudio = false;
    const at = now(), messageId = existing?.id ?? randomUUID();
    context.db.transaction(() => {
      if (existing) {
        const changed = context.db.prepare("UPDATE ai_chat_messages SET status='processing' WHERE id=? AND status='failed' AND retry_safe=1").run(messageId).changes;
        if (changed !== 1) throw new ApiError(409, "chat_retry_ambiguous", "Confira o histórico antes de tentar novamente.");
      }
      else {
        context.db.prepare("INSERT INTO ai_chat_messages(id,chat_id,role,content,status,idempotency_key,created_at,retry_safe,attachment_fingerprint) VALUES(?,?,'user',?,'processing',?,?,1,?)")
          .run(messageId, chatId, input.content, input.idempotencyKey, at, fingerprint);
        if (input.attachments.length) {
          const insert = context.db.prepare("INSERT INTO ai_chat_attachments(id,message_id,position,file_name,mime_type,size_bytes,sha256,content,created_at) VALUES(?,?,?,?,?,?,?,?,?)");
          input.attachments.forEach((file, position) => insert.run(file.id, messageId, position, file.fileName, file.mimeType, file.sizeBytes, file.sha256, file.content, at));
        }
      }
      context.db.prepare("UPDATE ai_chats SET updated_at=?,last_message_at=? WHERE id=?")
        .run(at, at, chatId);
    }).immediate();

    const turn: ActiveTurn = { chatId, memberId: actor.memberId, text: "", status: "processing", writeStarted: false };
    activeTurns.set(messageId, turn);

    try {
      const audioFiles = input.attachments.filter(file => file.mimeType.startsWith("audio/"));
      if (audioFiles.length) {
        const status = await runtime.status();
        useNativeAudio = status.nativeAudio === true;
        if (!useNativeAudio) {
          if (!isChatAudioTranscriptionAvailable()) throw new ChatAudioError("chat_audio_unavailable");
          const saved = context.db.prepare("SELECT position,sha256,transcript_text transcriptText FROM ai_chat_attachments WHERE message_id=? ORDER BY position").all(messageId) as Array<{ position: number; sha256: string; transcriptText: string | null }>;
          const audioToTranscribe = input.attachments.flatMap((file, position) => {
            if (!file.mimeType.startsWith("audio/")) return [];
            const cached = saved.find(row => row.position === position && row.sha256 === file.sha256)?.transcriptText;
            return cached == null ? [{ file, position }] : [];
          });
          const transcripts = new Map<number,string>(saved.filter(row => row.transcriptText !== null).map(row => [row.position, row.transcriptText!]));
          const controller = new AbortController();
          const transcriptionTimer = setTimeout(() => controller.abort(), 60_000);
          try {
            const results = await Promise.allSettled(audioToTranscribe.map(({ file }) => transcribeChatAudio({ bytes: file.content, fileName: file.fileName, mimeType: file.mimeType, signal: controller.signal })));
            const failed = results.findIndex(result => result.status === "rejected");
            results.forEach((result, index) => { if (result.status === "fulfilled") transcripts.set(audioToTranscribe[index].position, result.value); });
            context.db.transaction(() => {
              const updateTranscript = context.db.prepare("UPDATE ai_chat_attachments SET transcript_text=? WHERE message_id=? AND position=?");
              for (const [position, transcript] of transcripts) updateTranscript.run(transcript, messageId, position);
            }).immediate();
            if (failed >= 0) throw results[failed].status === "rejected" ? results[failed].reason : new ChatAudioError("chat_audio_transcription_failed");
          } finally { clearTimeout(transcriptionTimer); }
          const transcriptBlock = [...transcripts.entries()].sort(([a],[b]) => a-b).map(([,text], index) => `Áudio anexado ${index + 1}:\n${text}`).join("\n\n");
          prompt = [input.content, transcriptBlock].filter(Boolean).join("\n\n");
        }
      }
      const result = await runtime.sendTurn({
        chatId,
        threadId: chat.codex_thread_id,
        workspacePath: chat.workspace_path,
        memberId: actor.memberId,
        prompt,
        attachments: input.attachments.filter(file => !file.mimeType.startsWith("audio/") || useNativeAudio).map(({ mimeType, dataUrl }) => ({ mimeType, dataUrl })),
        onDelta: delta => { turn.text += delta; },
        onWriteStart: () => {
          turn.writeStarted = true;
          context.db.prepare("UPDATE ai_chat_messages SET retry_safe=0 WHERE id=? AND status='processing'").run(messageId);
        },
      });
      const answerAt = now(), answerId = randomUUID();
      context.db.transaction(() => {
        context.db.prepare("UPDATE ai_chats SET codex_thread_id=?,title=CASE WHEN title='Nova conversa' THEN ? ELSE title END,updated_at=?,last_message_at=? WHERE id=?")
          .run(result.threadId, (input.content || input.attachments.map(file => file.fileName).join(", ")).slice(0, 80), answerAt, answerAt, chatId);
        context.db.prepare("UPDATE ai_chat_messages SET status='completed' WHERE id=?").run(messageId);
        context.db.prepare("INSERT INTO ai_chat_messages(id,chat_id,role,content,status,in_reply_to_message_id,created_at) VALUES(?,?,'assistant',?,'completed',?,?)")
          .run(answerId, chatId, result.text, messageId, answerAt);
      }).immediate();
      turn.status = "completed";
      turn.text = result.text;
      reply.code(201);
      return { replayed: false, ...getCompletedTurnResult(context.db, chatId, messageId), model: result.model, effort: result.effort };
    } catch (error) {
      turn.status = "failed";
      context.db.prepare("UPDATE ai_chat_messages SET status='failed' WHERE id=? AND status='processing'").run(messageId);
      if (error instanceof ChatAudioError) {
        const message = error.code === "chat_audio_unavailable"
          ? "Áudio indisponível: configure OURHOME_AUDIO_OPENAI_API_KEY no host para transcrever anexos."
          : "Não foi possível transcrever o áudio. Confira o arquivo e tente novamente.";
        return reply.code(503).send({ error: { code: error.code, message } });
      }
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
  });
}
