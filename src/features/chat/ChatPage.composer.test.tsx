// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { ChatPage } from "./ChatPage";
import { api, apiBinary } from "../../lib/api";
import { sendChatMessageStream } from "./chat-stream";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/api")>(),
  api: vi.fn(),
  apiBinary: vi.fn(),
}));
vi.mock("./chat-stream", () => ({ sendChatMessageStream: vi.fn() }));
const apiMock = vi.mocked(api);
const apiBinaryMock = vi.mocked(apiBinary);
const streamMock = vi.mocked(sendChatMessageStream);

function Shell() { return <Outlet context={{ activeMemberId: "member-a" }} />; }

function renderChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Routes><Route element={<Shell />}><Route path="/" element={<ChatPage />} /></Route></Routes></MemoryRouter></QueryClientProvider>);
  return client;
}

describe("ChatPage composer", () => {
  beforeEach(() => {
    let uuidCounter = 0;
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => `stable-test-uuid-${++uuidCounter}` });
    localStorage.setItem("ourhome.activeMemberId", "member-a");
    apiMock.mockImplementation(async (path) => {
      if (path === "/ai/chat/status") return { available: true, audioAvailable: true, model: "gpt-6-luna", effort: "max" } as never;
      if (path === "/ai/chats") return [{ id: "chat-a", title: "Conversa", createdAt: "", updatedAt: "", lastMessageAt: null }] as never;
      if (path.endsWith("/messages")) return [] as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    streamMock.mockResolvedValue({ userMessageId: "u1", assistantMessage: { id: "a1", role: "assistant", content: "ok", status: "completed", createdAt: "" } });
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

  it("loads historical media only after the user opens it", async () => {
    apiMock.mockImplementation(async (path) => {
      if (path === "/ai/chat/status") return { available: true, audioAvailable: true, model: "gpt-6-luna", effort: "max" } as never;
      if (path === "/ai/chats") return [{ id: "chat-a", title: "Conversa", createdAt: "", updatedAt: "", lastMessageAt: null }] as never;
      if (path.endsWith("/messages")) return [{ id: "u1", role: "user", content: "", status: "completed", createdAt: "", attachments: [{ id: "img-1", fileName: "foto.png", mimeType: "image/png", sizeBytes: 8 }] }] as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:chat-image");
    apiBinaryMock.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    renderChat();
    expect(await screen.findByText("foto.png")).toBeTruthy();
    expect(apiBinaryMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ver imagem" }));
    expect(await screen.findByAltText("foto.png")).toBeTruthy();
    expect(apiBinaryMock).toHaveBeenCalledWith("/ai/chats/chat-a/attachments/img-1");
    createUrl.mockRestore();
  });

  it("records using the supported MP4 MIME and attaches the recording to its original composer", async () => {
    const mediaDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const recorderDescriptor = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }) } });
    class FakeRecorder {
      static isTypeSupported = (type: string) => type === "audio/mp4";
      state: RecordingState = "inactive";
      mimeType: string;
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: ((event: Event) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      constructor(_stream: MediaStream, options?: MediaRecorderOptions) { this.mimeType = `${options?.mimeType ?? "audio/mp4"};codecs=mp4a.40.2`; }
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob([new Uint8Array([1,2,3])]) } as BlobEvent); this.onstop?.(new Event("stop")); }
    }
    Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeRecorder as unknown as typeof MediaRecorder });
    try {
      renderChat();
      fireEvent.click(await screen.findByRole("button", { name: "Gravar áudio" }));
      fireEvent.click(await screen.findByRole("button", { name: "Parar gravação" }));
      await screen.findByText(/audio-.*\.m4a/);
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
      await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));
      expect(streamMock.mock.calls[0][1].files?.[0].type).toBe("audio/mp4");
      expect(stopTrack).toHaveBeenCalledOnce();
    } finally {
      if (mediaDescriptor) Object.defineProperty(navigator, "mediaDevices", mediaDescriptor); else Reflect.deleteProperty(navigator, "mediaDevices");
      if (recorderDescriptor) Object.defineProperty(globalThis, "MediaRecorder", recorderDescriptor); else Reflect.deleteProperty(globalThis, "MediaRecorder");
    }
  });

  it("stops a permission stream that resolves after switching active residents", async () => {
    let resolvePermission!: (stream: MediaStream) => void;
    const permission = new Promise<MediaStream>(resolve => { resolvePermission = resolve; });
    const mediaDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const recorderDescriptor = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(() => permission) } });
    Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class { static isTypeSupported = () => true; } });
    function SwitchShell() { const [member, setMember] = useState("member-a"); return <><button onClick={() => setMember("member-b")}>Trocar morador</button><Outlet context={{ activeMemberId: member }} /></>; }
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      render(<QueryClientProvider client={client}><MemoryRouter><Routes><Route element={<SwitchShell />}><Route path="/" element={<ChatPage />} /></Route></Routes></MemoryRouter></QueryClientProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "Gravar áudio" }));
      fireEvent.click(screen.getByRole("button", { name: "Trocar morador" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Gravar áudio" })).toBeTruthy());
      resolvePermission({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
      await waitFor(() => expect(stopTrack).toHaveBeenCalledOnce());
      expect(screen.queryByText(/audio-.*\.(m4a|webm|ogg|wav)/)).toBeNull();
    } finally {
      if (mediaDescriptor) Object.defineProperty(navigator, "mediaDevices", mediaDescriptor); else Reflect.deleteProperty(navigator, "mediaDevices");
      if (recorderDescriptor) Object.defineProperty(globalThis, "MediaRecorder", recorderDescriptor); else Reflect.deleteProperty(globalThis, "MediaRecorder");
    }
  });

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

  it("keeps a selected attachment with text in the same optimistic send", async () => {
    renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "o que aparece aqui?" } });
    const file = new File([new Uint8Array([137,80,78,71,13,10,26,10])], "foto.png", { type: "image/png" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));
    expect(streamMock.mock.calls[0][1]).toMatchObject({ content: "o que aparece aqui?", files: [file] });
    expect(textarea.value).toBe("");
  });

  it("retains the draft and idempotency key after failure for retry", async () => {
    streamMock.mockRejectedValueOnce(Object.assign(new Error("Codex indisponível"), { code: "codex_usage_limit" }));
    renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "repetir com segurança" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Limite de uso do Codex atingido");
    expect(textarea.value).toBe("repetir com segurança");
    streamMock.mockResolvedValueOnce({ userMessageId: "u2", assistantMessage: { id: "a2", role: "assistant", content: "feito", status: "completed", createdAt: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2));
    expect(streamMock.mock.calls[1][1].idempotencyKey).toBe(streamMock.mock.calls[0][1].idempotencyKey);
  });

  it.each([true, false])("reconciles early %s-format history before the POST completes", async (supportsIdempotencyKey) => {
    let resolveSend!: (result: { userMessageId: string; assistantMessage: { id: string; role: "assistant"; content: string; status: "completed"; createdAt: string } }) => void;
    const history: Array<{ id: string; role: "user" | "assistant"; content: string; status: "processing" | "completed" | "failed"; createdAt: string; idempotencyKey?: string | null }> = [];
    apiMock.mockImplementation(async (path) => {
      if (path === "/ai/chat/status") return { available: true, audioAvailable: true, model: "gpt-6-luna", effort: "max" } as never;
      if (path === "/ai/chats") return [{ id: "chat-a", title: "Conversa", createdAt: "", updatedAt: "", lastMessageAt: null }] as never;
      if (path.endsWith("/messages")) return history as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    streamMock.mockReturnValueOnce(new Promise((resolve) => { resolveSend = resolve; }));
    const client = renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "mensagem inicial" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));

    expect(textarea.value).toBe("");
    expect(textarea.disabled).toBe(false);
    const log = screen.getByRole("log");
    const bubbles = within(log).getAllByText("mensagem inicial");
    expect(bubbles).toHaveLength(1);
    const transcriptMessages = Array.from(log.querySelectorAll(".chat-message"));
    expect(transcriptMessages[0].classList.contains("chat-message--user")).toBe(true);
    expect(transcriptMessages[1].classList.contains("chat-message--assistant")).toBe(true);
    expect(transcriptMessages[1].textContent).toContain("Aguardando resposta");

    const idempotencyKey = streamMock.mock.calls[0][1].idempotencyKey;
    fireEvent.change(textarea, { target: { value: "próximo rascunho" } });
    history.push(
      { id: "server-user", role: "user", content: "mensagem inicial", status: "processing", createdAt: "2026-12-02T12:00:00Z", ...(supportsIdempotencyKey ? { idempotencyKey } : {}) },
    );
    await act(async () => { await client.refetchQueries({ queryKey: ["aiChat", "member-a", "chat-a", "messages"] }); });
    const updatedLog = screen.getByRole("log");
    expect(within(updatedLog).getAllByText("mensagem inicial")).toHaveLength(1);
    expect(textarea.value).toBe("próximo rascunho");

    history.length = 0;
    history.push(
      { id: "server-user", role: "user", content: "mensagem inicial", status: "completed", createdAt: "2026-12-02T12:00:00Z", idempotencyKey },
      { id: "server-assistant", role: "assistant", content: "resposta final", status: "completed", createdAt: "2026-12-02T12:00:01Z" },
    );
    await act(async () => {
      resolveSend({ userMessageId: "server-user", assistantMessage: { id: "server-assistant", role: "assistant", content: "resposta final", status: "completed", createdAt: "2026-12-02T12:00:01Z" } });
    });
    await screen.findByText("resposta final");
    expect(textarea.value).toBe("próximo rascunho");
    expect(within(screen.getByRole("log")).getAllByText("mensagem inicial")).toHaveLength(1);
  });

  it("requires a history acknowledgement before assigning a new key after a possibly written turn", async () => {
    streamMock.mockRejectedValueOnce(Object.assign(new Error("confira o histórico"), { code: "chat_retry_ambiguous" }));
    renderChat();
    const textarea = await screen.findByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "anotar compra" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Já conferi o histórico; tentar novamente" }));
    streamMock.mockResolvedValueOnce({ userMessageId: "u3", assistantMessage: { id: "a3", role: "assistant", content: "feito", status: "completed", createdAt: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2));
    expect(streamMock.mock.calls[1][1].idempotencyKey).not.toBe(streamMock.mock.calls[0][1].idempotencyKey);
  });
});
