// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

describe("chat API errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the stable provider code and a valid retry time from the error payload", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: "chat_retry_ambiguous", causeCode: "codex_usage_limit", message: "Codex failed", retryAt: "2026-12-03T14:30:00.000Z" },
    }), { status: 503, headers: { "Content-Type": "application/json" } })));
    let thrown: (Error & { code?: string; retryAt?: string }) | undefined;
    try { await api("/ai/chats/chat-a/messages", { method: "POST", body: { content: "oi", idempotencyKey: "stable-key-123" } }); }
    catch (error) { thrown = error as Error & { code?: string; retryAt?: string }; }
    expect(thrown?.code).toBe("chat_retry_ambiguous");
    expect(thrown?.retryAt).toBe("2026-12-03T14:30:00.000Z");
    expect((thrown as Error & { causeCode?: string })?.causeCode).toBe("codex_usage_limit");
    expect(thrown?.message).not.toContain("Codex failed");
  });

  it("ignores an invalid retry timestamp", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: "codex_usage_limit", message: "Codex failed", retryAt: "later" },
    }), { status: 503, headers: { "Content-Type": "application/json" } })));
    let thrown: (Error & { retryAt?: string }) | undefined;
    try { await api("/ai/chats/chat-a/messages", { method: "POST", body: { content: "oi", idempotencyKey: "stable-key-123" } }); }
    catch (error) { thrown = error as Error & { retryAt?: string }; }
    expect(thrown?.retryAt).toBeUndefined();
  });
});
