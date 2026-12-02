import { api, getActiveMemberId } from "../../lib/api";

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; status: "processing" | "completed" | "failed"; createdAt: string };
type TurnSnapshot = { status: "processing" | "completed" | "failed"; text: string };
type SendResult = { assistantMessage: ChatMessage };

const pause = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
  const timer = setTimeout(resolve, 120);
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
});

export async function sendChatMessageStream(
  chatId: string,
  body: { content: string; idempotencyKey: string },
  options: { memberId: string; onDelta: (delta: string) => void; signal?: AbortSignal },
): Promise<{ assistantMessage: ChatMessage }> {
  const assertActor = () => {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (getActiveMemberId() !== options.memberId) throw new Error("O morador ativo mudou durante o envio.");
  };
  const path = `/ai/chats/${encodeURIComponent(chatId)}`;
  assertActor();
  const post = api<SendResult>(`${path}/messages`, { method: "POST", body });
  let delivered = "";
  while (true) {
    assertActor();
    const snapshot = await api<TurnSnapshot>(`${path}/turns/${encodeURIComponent(body.idempotencyKey)}`);
    assertActor();
    if (snapshot.text.startsWith(delivered)) {
      const delta = snapshot.text.slice(delivered.length);
      if (delta) options.onDelta(delta);
      delivered = snapshot.text;
    } else if (snapshot.text && !delivered) {
      options.onDelta(snapshot.text);
      delivered = snapshot.text;
    }
    if (snapshot.status !== "processing") break;
    await pause(options.signal);
  }
  assertActor();
  const result = await post;
  assertActor();
  if (result.assistantMessage.content.startsWith(delivered)) {
    const delta = result.assistantMessage.content.slice(delivered.length);
    if (delta) options.onDelta(delta);
  }
  return result;
}
