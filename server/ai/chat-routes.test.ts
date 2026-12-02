import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { AiChatRuntime } from "./chat-routes.js";

const multipartBoundary = "chat-attach-boundary";
const tinyPng = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(4),Buffer.from("IHDR"),Buffer.alloc(12),Buffer.from("IDATx"),Buffer.from([0,0,0,0]),Buffer.from("IEND"),Buffer.alloc(4)]);
function chatMultipart(content: string, idempotencyKey: string, bytes = tinyPng, mime = "image/png", fileName = "foto.png") {
  return Buffer.concat([
    Buffer.from(`--${multipartBoundary}\r\nContent-Disposition: form-data; name="content"\r\n\r\n${content}\r\n`),
    Buffer.from(`--${multipartBoundary}\r\nContent-Disposition: form-data; name="idempotencyKey"\r\n\r\n${idempotencyKey}\r\n`),
    Buffer.from(`--${multipartBoundary}\r\nContent-Disposition: form-data; name="files"; filename="${fileName}"\r\nContent-Type: ${mime}\r\n\r\n`), bytes,
    Buffer.from(`\r\n--${multipartBoundary}--\r\n`),
  ]);
}

describe("OurHome Codex chat routes", () => {
  let app: FastifyInstance;
  let memberId = "";
  const runtime: AiChatRuntime = {
    status: async () => ({ available: true, model: "gpt-6-luna", effort: "max" }),
    prepareConversation: async (id) => `C:/portable/ai-chat/workspace/${id}`,
    sendTurn: vi.fn(async ({ threadId, prompt }) => ({
      text: `Conferido: ${prompt}`,
      threadId: threadId ?? "thread-1",
      model: "gpt-6-luna",
      effort: "max",
    })),
  };

  beforeEach(async () => {
    app = buildApp({ databasePath: ":memory:", aiChat: runtime });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "Teste", memberName: "Ana" } });
    memberId = setup.json().context.memberId as string;
    vi.mocked(runtime.sendTurn).mockClear();
  });
  afterEach(async () => { await app.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("keeps one chat thread per conversation and replays a sent message", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    expect(created.statusCode).toBe(201);
    const chatId = created.json().id as string;
    const payload = { content: "Acabou os tomate tudo", idempotencyKey: "msg-0001" };
    const first = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers, payload });
    const replay = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers, payload });
    expect(first.statusCode).toBe(201);
    expect(first.json().assistantMessage.content).toBe("Conferido: Acabou os tomate tudo");
    expect(replay.json().replayed).toBe(true);
    expect(runtime.sendTurn).toHaveBeenCalledTimes(1);
    const history = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/messages`, headers });
    expect(history.json()).toHaveLength(2);
    expect(history.json().find((message: { role: string }) => message.role === "user").idempotencyKey).toBe(payload.idempotencyKey);
    expect(history.headers["cache-control"]).toBe("private, no-store");
  });

  it("exposes incremental text until completion, then final text and no active cache", async () => {
    let emit: ((delta: string) => void) | undefined;
    let finish!: (value: { text: string; threadId: string; model: string; effort: string }) => void;
    vi.mocked(runtime.sendTurn).mockImplementationOnce(async ({ onDelta }) => {
      emit = onDelta;
      return new Promise(resolve => { finish = resolve; });
    });
    const headers = { "x-ourhome-member-id": memberId };
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    const chat = created.json();
    const key = "stream-msg-1";
    const post = app.inject({ method: "POST", url: `/api/ai/chats/${chat.id}/messages`, headers, payload: { content: "pergunta", idempotencyKey: key } });
    await vi.waitFor(() => expect(emit).toBeTypeOf("function"));
    emit?.("Resposta ");
    const partial = await app.inject({ method: "GET", url: `/api/ai/chats/${chat.id}/turns/${key}`, headers });
    expect(partial.json()).toEqual({ status: "processing", text: "Resposta " });
    expect(partial.headers["cache-control"]).toBe("private, no-store");
    emit?.("final");
    try {
      const beforeFinish = await app.inject({ method: "GET", url: `/api/ai/chats/${chat.id}/turns/${key}`, headers });
      expect(beforeFinish.json()).toEqual({ status: "processing", text: "Resposta final" });
    } finally {
      finish({ text: "Resposta final", threadId: "thread-1", model: "gpt-6-luna", effort: "max" });
      await post;
    }
    const final = await app.inject({ method: "GET", url: `/api/ai/chats/${chat.id}/turns/${key}`, headers });
    expect(final.json()).toMatchObject({ status: "completed", text: "Resposta final", result: { userMessageId: expect.any(String), userAttachments: [], assistantMessage: { role: "assistant", content: "Resposta final", status: "completed" } } });
    expect(final.headers["cache-control"]).toBe("private, no-store");
  });

  it("retries a failed turn only when no write reached the OurHome broker", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    const chatId = created.json().id as string;
    const payload = { content: "Tente de novo", idempotencyKey: "safe-retry-key-1" };
    vi.mocked(runtime.sendTurn).mockImplementationOnce(async () => { throw Object.assign(new Error("quota"), { code: "codex_usage_limit", retryAt: "2026-12-04T00:00:00.000Z" }); });
    const failedReadOnly = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers, payload });
    expect(failedReadOnly.statusCode).toBe(503);
    expect(failedReadOnly.json().error).toMatchObject({ code: "codex_usage_limit", retryAt: "2026-12-04T00:00:00.000Z" });
    expect((await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/turns/${payload.idempotencyKey}`, headers })).json()).toMatchObject({ status: "failed", retrySafe: true });
    const retried = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers, payload });
    expect(retried.statusCode).toBe(201);

    const unsafePayload = { content: "Registre uma compra", idempotencyKey: "unsafe-retry-key-1" };
    vi.mocked(runtime.sendTurn).mockImplementationOnce(async ({ onWriteStart }) => {
      onWriteStart?.();
      throw new Error("Codex encerrou depois da ação");
    });
    const failedWrite = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers, payload: unsafePayload });
    expect(failedWrite.statusCode).toBe(503);
    expect(failedWrite.json().error.code).toBe("chat_retry_ambiguous");
    expect((await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/turns/${unsafePayload.idempotencyKey}`, headers })).json()).toMatchObject({ status: "failed", retrySafe: false });
    const refused = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers, payload: unsafePayload });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("chat_retry_ambiguous");
    expect(runtime.sendTurn).toHaveBeenCalledTimes(3);
  });

  it("scopes chat lists, histories, and writes to the active member and reports runtime availability", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    const chatId = created.json().id as string;
    const firstMessage = await app.inject({
      method: "POST",
      url: `/api/ai/chats/${chatId}/messages`,
      headers,
      payload: { content: "Minha conversa", idempotencyKey: "owner-message-1" },
    });
    expect(firstMessage.statusCode).toBe(201);
    const other = await app.inject({ method: "POST", url: "/api/members", headers, payload: { name: "Bia" } });
    const otherHeaders = { "x-ourhome-member-id": other.json().id as string };
    const otherChats = await app.inject({ method: "GET", url: "/api/ai/chats", headers: otherHeaders });
    const hidden = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/messages`, headers: otherHeaders });
    const hiddenTurn = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/turns/owner-message-1`, headers: otherHeaders });
    const forbiddenWrite = await app.inject({
      method: "POST",
      url: `/api/ai/chats/${chatId}/messages`,
      headers: otherHeaders,
      payload: { content: "Não sou a dona", idempotencyKey: "other-member-1" },
    });
    expect(otherChats.statusCode).toBe(200);
    expect(otherChats.json()).toEqual([]);
    expect(hidden.statusCode).toBe(404);
    expect(hidden.json().error.code).toBe("chat_not_found");
    expect(hiddenTurn.statusCode).toBe(404);
    expect(forbiddenWrite.statusCode).toBe(404);
    expect(forbiddenWrite.json().error.code).toBe("chat_not_found");
    expect(runtime.sendTurn).toHaveBeenCalledTimes(1);

    const unavailable = buildApp({ databasePath: ":memory:" });
    await unavailable.ready();
    try {
      const status = await unavailable.inject({ method: "GET", url: "/api/ai/chat/status" });
      expect(status.json()).toMatchObject({ available: false, code: "portable_host_required", model: "gpt-6-luna", effort: "max" });
    } finally { await unavailable.close(); }
  });

  it("persists validated media, sends it in the turn, replays identical bytes, and scopes reads to the chat owner", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    const chatId = created.json().id as string;
    const options = { method: "POST" as const, url: `/api/ai/chats/${chatId}/messages`, headers: { ...headers, "content-type": `multipart/form-data; boundary=${multipartBoundary}` }, payload: chatMultipart("O que é isso?", "image-msg-001") };
    const first = await app.inject(options);
    expect(first.statusCode).toBe(201);
    expect(runtime.sendTurn).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: "O que é isso?", attachments: [expect.objectContaining({ mimeType: "image/png", dataUrl: expect.stringMatching(/^data:image\/png;base64,/) })] }));
    const replay = await app.inject(options);
    expect(replay.json().replayed).toBe(true);
    const turn = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/turns/image-msg-001`, headers });
    expect(turn.json()).toMatchObject({ status: "completed", result: { userMessageId: first.json().userMessageId, userAttachments: first.json().userAttachments, assistantMessage: first.json().assistantMessage } });
    expect(runtime.sendTurn).toHaveBeenCalledTimes(1);
    const changed = Buffer.from(tinyPng); changed[28] ^= 1;
    const conflict = await app.inject({ ...options, payload: chatMultipart("O que é isso?", "image-msg-001", changed) });
    expect(conflict.statusCode).toBe(409);
    const invalid = await app.inject({ ...options, payload: chatMultipart("", "invalid-img-01", Buffer.from("not an image")) });
    expect(invalid.statusCode).toBe(400);
    const mismatch = await app.inject({ ...options, payload: chatMultipart("", "mismatch-img-01", tinyPng, "image/jpeg") });
    expect(mismatch.statusCode).toBe(400);
    const octet = await app.inject({ ...options, payload: chatMultipart("", "octet-img-001", tinyPng, "application/octet-stream") });
    expect(octet.statusCode).toBe(201);
    const history = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/messages`, headers });
    const attachment = history.json().find((message: { role: string }) => message.role === "user").attachments[0];
    expect(attachment).toMatchObject({ fileName: "foto.png", mimeType: "image/png", sizeBytes: tinyPng.length });
    expect(attachment.content).toBeUndefined();
    const read = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/attachments/${attachment.id}`, headers });
    expect(read.statusCode).toBe(200);
    expect(read.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(read.rawPayload).equals(tinyPng)).toBe(true);
  });

  it("transcribes audio without sending prompt text, caches successful transcription, and replays without another provider call", async () => {
    vi.stubEnv("OURHOME_AUDIO_OPENAI_API_KEY", "test-secret");
    const providerFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const form = init?.body as FormData;
      expect([...form.keys()].sort()).toEqual(["file", "model", "response_format"]);
      expect(form.get("model")).toBe("gpt-transcribe");
      expect(form.get("file")).toBeInstanceOf(File);
      return new Response(JSON.stringify({ text: "transcript words" }), { status: 200 });
    });
    vi.stubGlobal("fetch", providerFetch);
    const headers = { "x-ourhome-member-id": memberId };
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    const chatId = created.json().id as string;
    const audio = Buffer.from([0x1a,0x45,0xdf,0xa3,0x00,0x01]);
    const options = { method: "POST" as const, url: `/api/ai/chats/${chatId}/messages`, headers: { ...headers, "content-type": `multipart/form-data; boundary=${multipartBoundary}` }, payload: chatMultipart("extra user context", "audio-msg-001", audio, "audio/webm", "voice.webm") };
    const first = await app.inject(options);
    expect(first.statusCode).toBe(201);
    expect(runtime.sendTurn).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: "extra user context\n\nÁudio anexado 1:\ntranscript words", attachments: [] }));
    expect(providerFetch).toHaveBeenCalledOnce();
    const replay = await app.inject(options);
    expect(replay.json().replayed).toBe(true);
    expect(providerFetch).toHaveBeenCalledOnce();
  });

  it("exposes unavailable audio status and never starts Codex when transcription is not configured", async () => {
    vi.stubEnv("OURHOME_AUDIO_OPENAI_API_KEY", "");
    const headers = { "x-ourhome-member-id": memberId };
    const status = await app.inject({ method: "GET", url: "/api/ai/chat/status" });
    expect(status.json().audioAvailable).toBe(false);
    const created = await app.inject({ method: "POST", url: "/api/ai/chats", headers, payload: {} });
    const chatId = created.json().id as string;
    const audio = Buffer.from([0x1a,0x45,0xdf,0xa3,0x00,0x01]);
    const failed = await app.inject({ method: "POST", url: `/api/ai/chats/${chatId}/messages`, headers: { ...headers, "content-type": `multipart/form-data; boundary=${multipartBoundary}` }, payload: chatMultipart("", "audio-no-key-01", audio, "audio/webm", "voice.webm") });
    expect(failed.statusCode).toBe(503);
    expect(failed.json().error.code).toBe("chat_audio_unavailable");
    expect(runtime.sendTurn).not.toHaveBeenCalled();
    const history = await app.inject({ method: "GET", url: `/api/ai/chats/${chatId}/messages`, headers });
    expect(history.json().filter((message: { role: string }) => message.role === "user")).toHaveLength(1);
    expect(history.json().find((message: { role: string }) => message.role === "user").status).toBe("failed");
  });
});
