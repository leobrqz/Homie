import "../../i18n";
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18next from "../../i18n";
import type { PantryData } from "./types";
import { pantryKey } from "./hooks";
import { ShoppingPage } from "./ShoppingPage";

const pantry: PantryData = {
  items: [],
  shortages: [],
  shopping: [{
    id: "shopping-1",
    itemId: null,
    description: "Detergente",
    shortageId: null,
    quantity: null,
    remainingQuantity: null,
    unitId: null,
    priority: "high",
    assignedMemberId: null,
    notes: null,
    status: "open",
    createdAt: "2026-10-01T12:00:00.000Z",
    createdByMemberId: "member-1",
  }, {
    id: "shopping-2",
    itemId: null,
    description: null,
    shortageId: null,
    quantity: null,
    remainingQuantity: null,
    unitId: null,
    priority: "normal",
    assignedMemberId: null,
    notes: null,
    status: "open",
    createdAt: "2026-10-02T12:00:00.000Z",
    createdByMemberId: "member-1",
  }],
  purchases: [],
  movements: [],
};

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
  client.setQueryData(pantryKey, pantry);
  client.setQueryData(["catalog"], []);
  client.setQueryData(["members"], []);
  client.setQueryData(["local-context"], {
    setupRequired: false,
    context: {
      householdId: "home",
      householdName: "Casa",
      timezone: "America/Sao_Paulo",
      memberId: "member-1",
      memberName: "Morador",
    },
  });
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => [],
  })));
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ShoppingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup() };
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18next.changeLanguage("pt-BR");
});

describe("ShoppingPage localization", () => {
  it("formats reconciliation labels without question mark placeholders", () => {
    expect(i18next.t("shopping.purchase.reconcileLabel", {
      ns: "pantry",
      lng: "en",
      item: "Rice",
    })).toBe("Quantity deducted from Rice");
  });

  it("localizes item status and accessible actions when the language changes", async () => {
    const { user } = setup();
    expect(await screen.findAllByText("Quantidade não definida")).toHaveLength(2);
    expect(screen.getByText(/Prioridade alta/)).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Selecionar Detergente" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Editar Detergente" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Selecionar Item sem nome" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Editar Item sem nome" })).toBeTruthy();

    await i18next.changeLanguage("en");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select Detergente" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Edit Detergente" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Select Unnamed item" })).toBeTruthy();

    await user.click(screen.getByRole("checkbox", { name: "Select Detergente" }));
    expect(screen.getByText("1 item selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Direct purchase" }));
    expect(screen.getByRole("heading", { name: "Record purchase" })).toBeTruthy();
    expect(screen.getByText("Partial purchases keep the remaining quantity open. Prices and payment details are optional.")).toBeTruthy();
  });
});
