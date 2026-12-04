import "../../i18n";
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickShoppingCapture } from "./HomePage";
import { pantryKey } from "../pantry/hooks";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <QuickShoppingCapture />
    </QueryClientProvider>,
  );
  return { client, user: userEvent.setup() };
}

describe("QuickShoppingCapture interactions", () => {
  it("submits by Enter, clears and refocuses the input, and invalidates pantry", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ id: "shopping-1", description: "Café" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const { client, user } = setup();
    client.setQueryData(pantryKey, { shopping: [] });
    const input = screen.getByRole("textbox", {
      name: "Nome do item",
    }) as HTMLInputElement;

    await user.type(input, "  Café  ");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const [path, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/pantry/shopping");
    expect(JSON.parse(String(options.body))).toEqual({ description: "Café" });
    await waitFor(() => expect(input.value).toBe(""));
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(screen.getByRole("status").textContent).toContain("Adicionado à lista.");
    expect(client.getQueryState(pantryKey)?.isInvalidated).toBe(true);
  });

  it("keeps the item name and announces the API error when submission fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: "Não foi possível adicionar." } }),
      }),
    );
    const { user } = setup();
    const input = screen.getByRole("textbox", {
      name: "Nome do item",
    }) as HTMLInputElement;

    await user.type(input, "Arroz");
    await user.keyboard("{Enter}");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("concluir esta ação");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(input.value).toBe("Arroz");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });
});
