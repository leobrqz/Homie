// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  context: {
    setupRequired: false,
    context: {
      householdId: "house-1",
      householdName: "Casa",
      timezone: "Europe/Lisbon",
      memberId: "member-1",
      memberName: "Ana",
    },
  },
}));

vi.mock("../../lib/api", () => ({
  api: mocks.api,
  isNativeApp: () => false,
}));

vi.mock("../local-context/hooks", () => ({
  useLocalContext: () => ({ data: mocks.context }),
  useMembers: () => ({ data: [] }),
  useCatalog: () => ({ data: [] }),
}));

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SettingsPage />
    </QueryClientProvider>,
  );
}

describe("Household timezone selector", () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.api.mockReset().mockResolvedValue(mocks.context);
    mocks.context.context.timezone = "Europe/Lisbon";
  });

  it("preserves an already configured timezone outside the preset list", async () => {
    renderSettings();

    const selector = screen.getByRole("combobox", { name: /^Fuso horário/ });
    expect(selector).toHaveProperty("value", "Europe/Lisbon");
    expect(screen.getByRole("option", { name: "Fuso configurado atualmente (Europe/Lisbon)" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Fuso horário" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/api/household", {
      method: "PATCH",
      body: { name: "Casa", timezone: "Europe/Lisbon" },
    }));
  });

  it("shows friendly Portuguese labels and submits the selected IANA ID", async () => {
    renderSettings();

    const selector = screen.getByRole("combobox", { name: /^Fuso horário/ });
    expect(screen.getByRole("option", { name: "Brasília e São Paulo" }).getAttribute("value")).toBe("America/Sao_Paulo");
    fireEvent.change(selector, { target: { value: "America/Manaus" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/api/household", {
      method: "PATCH",
      body: { name: "Casa", timezone: "America/Manaus" },
    }));
  });
});
