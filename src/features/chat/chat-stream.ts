import { api, getActiveMemberId } from "../../lib/api";

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; status: "processing" | "completed" | "failed"; createdAt: string };
type TurnSnapshot = { status: "pending" | "processing" | "completed" | "failed"; text: string };
export type SendResult = { userMessageId: string; userAttachments?: Array<{ id: string; fileName: string; mimeType: string; sizeBytes: number }>; assistantMessage: ChatMessage | null };

const pause = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
  const timer: { id?: ReturnType<typeof setTimeout> } = {};
  const onAbort = () => { if (timer.id) clearTimeout(timer.id); reject(new DOMException("Aborted", "AbortError")); };
  timer.id = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, 325);
  signal?.addEventListener("abort", onAbort, { once: true });
});

export async function sendChatMessageStream(
  chatId: string,
  body: { content: string; idempotencyKey: string; files?: File[] },
  options: { memberId: string; onDelta: (delta: string) => void; signal?: AbortSignal },
): Promise<SendResult> {
  const assertActor = () => {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (getActiveMemberId() !== options.memberId) throw new Error("O morador ativo mudou durante o envio.");
  };
  const path = `/ai/chats/${encodeURIComponent(chatId)}`;
  assertActor();
  let postFinished = false;
  let payload: unknown = body;
  if (body.files?.length) {
    const form = new FormData();
    form.append("content", body.content);
    form.append("idempotencyKey", body.idempotencyKey);
    body.files.forEach(file => form.append("files", file, file.name));
    payload = form;
  }
  const post = api<SendResult>(`${path}/messages`, { method: "POST", body: payload }).finally(() => { postFinished = true; });
  // Attach a rejection observer before the first poll so a failed POST cannot
  // become an unhandled rejection while a pending turn is being checked.
  void post.catch(() => undefined);
  let delivered = "";
  while (true) {
    assertActor();
    let snapshot: TurnSnapshot;
    try {
      snapshot = await api<TurnSnapshot>(`${path}/turns/${encodeURIComponent(body.idempotencyKey)}`);
    } catch {
      if (postFinished) return await post;
      await pause(options.signal);
      continue;
    }
    assertActor();
    if (snapshot.text.startsWith(delivered)) {
      const delta = snapshot.text.slice(delivered.length);
      if (delta) options.onDelta(delta);
      delivered = snapshot.text;
    } else if (snapshot.text && !delivered) {
      options.onDelta(snapshot.text);
      delivered = snapshot.text;
    }
    if (snapshot.status === "failed") return await post;
    if (snapshot.status === "completed") break;
    if (postFinished) return await post;
    await pause(options.signal);
  }
  assertActor();
  const result = await post;
  assertActor();
  if (result.assistantMessage?.content.startsWith(delivered)) {
    const delta = result.assistantMessage.content.slice(delivered.length);
    if (delta) options.onDelta(delta);
  }
  return result;
}
