import "../../i18n";
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18next from "../../i18n";
import { HistoryPage } from "./InsightsPages";

function response(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18next.changeLanguage("pt-BR");
});

describe("HistoryPage pagination localization", () => {
  it("formats the page range as one translated template and updates when the language changes", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.startsWith("/api/fields?scope=")) return response([]);
      if (path === "/api/catalog" || path === "/api/members") return response([]);
      if (path === "/api/pantry") return response({
        items: [], shortages: [], shopping: [], purchases: [], movements: [],
      });
      if (path === "/api/views?scope=history") return response([]);
      if (path.startsWith("/api/history?")) return response({
        rows: [], total: 65, page: 1, pageSize: 50,
      });
      throw new Error(`Unexpected test request: ${path}`);
    }));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <HistoryPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();

    expect(await screen.findByText("Página 1 de 2")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Paginação do histórico" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Próxima" }));
    expect(await screen.findByText("Página 2 de 2")).toBeTruthy();

    await i18next.changeLanguage("en");
    await waitFor(() => expect(screen.getByText("Page 2 of 2")).toBeTruthy());
    expect(screen.getByRole("navigation", { name: "History pagination" })).toBeTruthy();
  });
});
