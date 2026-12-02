// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { ChatPage } from "./ChatPage";
import { api } from "../../lib/api";
import { sendChatMessageStream } from "./chat-stream";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/api")>(),
  api: vi.fn(),
}));
vi.mock("./chat-stream", () => ({ sendChatMessageStream: vi.fn() }));
const apiMock = vi.mocked(api);
const streamMock = vi.mocked(sendChatMessageStream);

function Shell() { return <Outlet context={{ activeMemberId: "member-a" }} />; }

function renderChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Routes><Route element={<Shell />}><Route path="/" element={<ChatPage />} /></Route></Routes></MemoryRouter></QueryClientProvider>);
}

describe("ChatPage composer", () => {
  beforeEach(() => {
    let uuidCounter = 0;
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => `stable-test-uuid-${++uuidCounter}` });
    localStorage.setItem("ourhome.activeMemberId", "member-a");
    apiMock.mockImplementation(async (path) => {
      if (path === "/ai/chat/status") return { available: true, model: "gpt-6-luna", effort: "max" } as never;
      if (path === "/ai/chats") return [{ id: "chat-a", title: "Conversa", createdAt: "", updatedAt: "", lastMessageAt: null }] as never;
      if (path.endsWith("/messages")) return [] as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    streamMock.mockResolvedValue({ assistantMessage: { id: "a1", role: "assistant", content: "ok", status: "completed", createdAt: "" } });
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

  it("sends with Enter, keeps Shift+Enter as a newline, and ignores IME confirmation", async () => {
    renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "pergunta" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true, keyCode: 229 });
    expect(streamMock).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));
  });

  it("retains the draft and idempotency key after failure for retry", async () => {
    streamMock.mockRejectedValueOnce(Object.assign(new Error("Codex indisponível"), { code: "codex_usage_limit" }));
    renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "repetir com segurança" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Limite de uso do Codex atingido");
    expect(textarea.value).toBe("repetir com segurança");
    streamMock.mockResolvedValueOnce({ assistantMessage: { id: "a2", role: "assistant", content: "feito", status: "completed", createdAt: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2));
    expect(streamMock.mock.calls[1][1].idempotencyKey).toBe(streamMock.mock.calls[0][1].idempotencyKey);
  });

  it("requires a history acknowledgement before assigning a new key after a possibly written turn", async () => {
    streamMock.mockRejectedValueOnce(Object.assign(new Error("confira o histórico"), { code: "chat_retry_ambiguous" }));
    renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "anotar compra" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Já conferi o histórico; tentar novamente" }));
    streamMock.mockResolvedValueOnce({ assistantMessage: { id: "a3", role: "assistant", content: "feito", status: "completed", createdAt: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2));
    expect(streamMock.mock.calls[1][1].idempotencyKey).not.toBe(streamMock.mock.calls[0][1].idempotencyKey);
  });
});
