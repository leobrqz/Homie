import { api, getActiveMemberId } from "../../lib/api";

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; status: "processing" | "completed" | "failed"; createdAt: string };
type TurnSnapshot = {
  status: "pending" | "processing" | "completed" | "failed";
  text: string;
  result?: SendResult;
  retrySafe?: boolean;
};
export type SendResult = { userMessageId: string; userAttachments?: Array<{ id: string; fileName: string; mimeType: string; sizeBytes: number }>; assistantMessage: ChatMessage | null };

const POLL_INTERVAL_MS = 325;
const POLL_TIMEOUT_MS = 8_000;
const COMPLETED_POST_GRACE_MS = 30_000;
const TOTAL_TURN_LIMIT_MS = 6 * 60_000;

function errorCode(error: unknown): string | undefined {
  return (error as { code?: unknown } | null)?.code as string | undefined;
}

function isTransportError(error: unknown): boolean {
  return ["request_failed", "network_unavailable"].includes(errorCode(error) ?? "");
}

type PostOutcome = { kind: "post"; result: SendResult } | { kind: "post-error"; error: unknown } | { kind: "post-transport-error"; error: unknown };

async function waitForPost(postOutcome: Promise<PostOutcome>, timeoutMs: number): Promise<PostOutcome | { kind: "expired" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      postOutcome,
      new Promise<{ kind: "expired" }>(resolve => { timer = setTimeout(() => resolve({ kind: "expired" }), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const pause = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
  const timer: { id?: ReturnType<typeof setTimeout> } = {};
  const onAbort = () => { if (timer.id) clearTimeout(timer.id); reject(new DOMException("Aborted", "AbortError")); };
  timer.id = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, POLL_INTERVAL_MS);
  signal?.addEventListener("abort", onAbort, { once: true });
});

function ambiguousResultError(): Error & { code: string; causeCode: string } {
  return Object.assign(new Error("Não foi possível confirmar o resultado do envio. Confira a conversa antes de tentar novamente."), {
    code: "chat_retry_ambiguous",
    causeCode: "request_failed",
  });
}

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
  const turnStartedAt = Date.now();
  assertActor();
  let payload: unknown = body;
  if (body.files?.length) {
    const form = new FormData();
    form.append("content", body.content);
    form.append("idempotencyKey", body.idempotencyKey);
    body.files.forEach(file => form.append("files", file, file.name));
    payload = form;
  }

  const postController = new AbortController();
  const post = api<SendResult>(`${path}/messages`, { method: "POST", body: payload, signal: postController.signal });
  let postPending = true;
  let postFinalOutcome: PostOutcome | undefined;
  const postOutcome: Promise<PostOutcome> = post.then(
    result => { postPending = false; postFinalOutcome = { kind: "post", result }; return postFinalOutcome; },
    error => {
      postPending = false;
      if (isTransportError(error)) {
        return { kind: "post-transport-error", error };
      }
      postFinalOutcome = { kind: "post-error", error };
      return postFinalOutcome;
    },
  );
  let delivered = "";
  let poll: Promise<TurnSnapshot> | undefined;

  const readSnapshot = async (): Promise<TurnSnapshot> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        api<TurnSnapshot>(`${path}/turns/${encodeURIComponent(body.idempotencyKey)}`, {
          signal: controller.signal,
          cache: "no-store",
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error("Timeout ao consultar o andamento da resposta."), { code: "request_failed" }));
          }, POLL_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const acceptText = (text: string) => {
    if (text.startsWith(delivered)) {
      const delta = text.slice(delivered.length);
      if (delta) options.onDelta(delta);
      delivered = text;
    } else if (text && !delivered) {
      options.onDelta(text);
      delivered = text;
    }
  };
  const finish = (result: SendResult, confirmedBySnapshot = false): SendResult => {
    assertActor();
    if (confirmedBySnapshot) postController.abort();
    const finalText = result.assistantMessage?.content;
    if (finalText?.startsWith(delivered)) {
      const delta = finalText.slice(delivered.length);
      if (delta) options.onDelta(delta);
    }
    return result;
  };

  while (true) {
    assertActor();
    if (Date.now() - turnStartedAt >= TOTAL_TURN_LIMIT_MS) throw ambiguousResultError();
    poll ??= readSnapshot();
    const races: Array<Promise<{ kind: "snapshot"; snapshot: TurnSnapshot } | { kind: "snapshot-error"; error: unknown } | PostOutcome>> = [
      poll.then(snapshot => ({ kind: "snapshot" as const, snapshot }), error => ({ kind: "snapshot-error" as const, error })),
    ];
    if (postPending || postFinalOutcome) races.push(postOutcome);
    const outcome = await Promise.race(races);
    if (outcome.kind === "post") return finish(outcome.result);
    if (outcome.kind === "post-error") throw outcome.error;
    if (outcome.kind === "post-transport-error") {
      await pause(options.signal);
      continue;
    }

    poll = undefined;
    assertActor();
    if (outcome.kind === "snapshot-error") {
      await pause(options.signal);
      continue;
    }

    const snapshot = outcome.snapshot;
    acceptText(snapshot.text);
    if (snapshot.status === "completed") {
      if (snapshot.result) return finish(snapshot.result, true);
      // Older hosts do not include result; wait a bounded time for POST's canonical payload.
      const final = await waitForPost(postOutcome, COMPLETED_POST_GRACE_MS);
      if (final.kind === "post") return finish(final.result);
      if (final.kind === "post-error") throw final.error;
      if (final.kind === "post-transport-error") throw ambiguousResultError();
      throw ambiguousResultError();
    }
    if (snapshot.status === "failed") {
      const final = await waitForPost(postOutcome, COMPLETED_POST_GRACE_MS);
      if (final.kind === "post") return finish(final.result);
      if (final.kind === "post-error") throw final.error;
      if (final.kind === "post-transport-error" && snapshot.retrySafe === true) throw final.error;
      if (final.kind === "expired" && snapshot.retrySafe === true) throw Object.assign(new Error("O envio não foi concluído e pode ser tentado novamente com segurança."), { code: "request_failed" });
      if (final.kind === "expired") throw ambiguousResultError();
      if (final.kind === "post-transport-error") throw ambiguousResultError();
    }
    await pause(options.signal);
  }
}
