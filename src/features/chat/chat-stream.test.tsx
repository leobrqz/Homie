import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, getActiveMemberId } from "../../lib/api";
import { sendChatMessageStream } from "./chat-stream";

vi.mock("../../lib/api", () => ({ api: vi.fn(), getActiveMemberId: vi.fn() }));

const apiMock = vi.mocked(api);
const result = {
  userMessageId: "user-1",
  userAttachments: [{ id: "attachment-1", fileName: "foto.png", mimeType: "image/png", sizeBytes: 12 }],
  assistantMessage: { id: "assistant-1", role: "assistant" as const, content: "Olá, tudo bem?", status: "completed" as const, createdAt: "2026-12-02T12:00:00Z" },
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

describe("sendChatMessageStream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getActiveMemberId).mockReturnValue("member-1");
  });

  it("emits partial text and uses completed snapshot result while POST is pending", async () => {
    const post = deferred<typeof result>();
    let reads = 0;
    apiMock.mockImplementation((path: string) => {
      if (path.endsWith("/messages")) return post.promise as never;
      reads += 1;
      return Promise.resolve(reads === 1
        ? { status: "processing", text: "Olá, " }
        : { status: "completed", text: result.assistantMessage.content, result }) as never;
    });
    const deltas: string[] = [];
    const sent = sendChatMessageStream("chat-1", { content: "oi", idempotencyKey: "key-1" }, { memberId: "member-1", onDelta: delta => deltas.push(delta) });
    await vi.waitFor(() => expect(reads).toBe(1));
    await vi.waitFor(() => expect(reads).toBe(2), { timeout: 1500 });
    await expect(sent).resolves.toEqual(result);
    expect(deltas.join("")).toBe(result.assistantMessage.content);
    expect(apiMock).toHaveBeenCalledWith(expect.stringContaining("/turns/key-1"), expect.objectContaining({ cache: "no-store" }));
  });

  it("lets a conclusive POST finish while a GET is stuck", async () => {
    const post = deferred<typeof result>();
    apiMock.mockImplementation((path: string) => path.endsWith("/messages") ? post.promise as never : new Promise(() => undefined) as never);
    const deltas: string[] = [];
    const sent = sendChatMessageStream("chat-1", { content: "oi", idempotencyKey: "key-2" }, { memberId: "member-1", onDelta: delta => deltas.push(delta) });
    post.resolve(result);
    await expect(sent).resolves.toEqual(result);
    expect(deltas.join("")).toBe(result.assistantMessage.content);
  });

  it("returns the canonical POST result for older hosts without snapshot result", async () => {
    const post = deferred<typeof result>();
    apiMock.mockImplementation((path: string) => path.endsWith("/messages")
      ? post.promise as never
      : Promise.resolve({ status: "completed", text: result.assistantMessage.content }) as never);
    const sent = sendChatMessageStream("chat-1", { content: "oi", idempotencyKey: "key-3" }, { memberId: "member-1", onDelta: () => undefined });
    post.resolve(result);
    await expect(sent).resolves.toEqual(result);
  });

  it("confirms a committed turn after the POST transport fails", async () => {
    const post = deferred<typeof result>();
    const firstSnapshot = deferred<{ status: string; text: string }>();
    let reads = 0;
    apiMock.mockImplementation((path: string) => {
      if (path.endsWith("/messages")) return post.promise as never;
      reads += 1;
      return (reads === 1
        ? firstSnapshot.promise
        : Promise.resolve({ status: "completed", text: result.assistantMessage.content, result })) as never;
    });
    const sent = sendChatMessageStream("chat-1", { content: "oi", idempotencyKey: "key-4" }, { memberId: "member-1", onDelta: () => undefined });
    post.reject(Object.assign(new Error("connection lost after commit"), { code: "request_failed" }));
    firstSnapshot.resolve({ status: "processing", text: "" });
    await expect(sent).resolves.toEqual(result);
    expect(reads).toBe(2);
  });

  it("observes a successful POST that settles between polling requests", async () => {
    const post = deferred<typeof result>();
    let reads = 0;
    apiMock.mockImplementation((path: string) => {
      if (path.endsWith("/messages")) return post.promise as never;
      reads += 1;
      return Promise.resolve({ status: "processing", text: "" }) as never;
    });
    const sent = sendChatMessageStream("chat-1", { content: "oi", idempotencyKey: "key-6" }, { memberId: "member-1", onDelta: () => undefined });
    await vi.waitFor(() => expect(reads).toBe(1));
    post.resolve(result);
    await expect(sent).resolves.toEqual(result);
  });

  it("propagates explicit HTTP errors without masking them with polling", async () => {
    const httpError = Object.assign(new Error("forbidden"), { code: "chat_not_found" });
    apiMock.mockImplementation((path: string) => path.endsWith("/messages")
      ? Promise.reject(httpError) as never
      : new Promise(() => undefined) as never);
    await expect(sendChatMessageStream("chat-1", { content: "oi", idempotencyKey: "key-5" }, { memberId: "member-1", onDelta: () => undefined }))
      .rejects.toBe(httpError);
  });
});
