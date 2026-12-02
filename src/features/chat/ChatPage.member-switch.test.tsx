// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPage } from "./ChatPage";
import { api } from "../../lib/api";

vi.mock("../../lib/api", () => ({ api: vi.fn() }));

const apiMock = vi.mocked(api);

function MemberShell() {
  const [activeMemberId, setActiveMemberId] = useState("member-ana");
  return <>
    <button onClick={() => {
      const next = activeMemberId === "member-ana" ? "member-bia" : "member-ana";
      localStorage.setItem("ourhome.activeMemberId", next);
      setActiveMemberId(next);
    }}>Trocar morador</button>
    <Outlet context={{ activeMemberId }} />
  </>;
}

describe("ChatPage resident scoping", () => {
  beforeEach(() => {
    localStorage.setItem("ourhome.activeMemberId", "member-ana");
    apiMock.mockImplementation(async (path) => {
      const memberId = localStorage.getItem("ourhome.activeMemberId");
      if (path === "/ai/chat/status")
        return { available: true, model: "gpt-6-luna", effort: "max" } as never;
      if (path === "/ai/chats") {
        const id = memberId === "member-ana" ? "chat-ana" : "chat-bia";
        return [{ id, title: memberId === "member-ana" ? "Conversa da Ana" : "Conversa da Bia", createdAt: "", updatedAt: "", lastMessageAt: null }] as never;
      }
      if (path.startsWith("/ai/chats/")) {
        const owner = path.includes("chat-ana") ? "Ana" : "Bia";
        return [{ id: `message-${owner.toLocaleLowerCase()}`, role: "assistant", content: `Histórico privado de ${owner}`, status: "completed", createdAt: "" }] as never;
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("switches conversation lists without showing the previous resident's messages or draft", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route element={<MemberShell />}>
              <Route path="/" element={<ChatPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Histórico privado de Ana")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "rascunho da Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Trocar morador" }));

    expect(screen.queryByText("Histórico privado de Ana")).toBeNull();
    await waitFor(() => expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(""));
    expect(await screen.findByText("Histórico privado de Bia")).toBeTruthy();
    expect(screen.queryByText("Conversa da Ana")).toBeNull();
    expect(screen.getByText("Conversa da Bia")).toBeTruthy();
  });
});
