import "../../i18n";
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18next from "../../i18n";
import type { CatalogEntryView } from "../../../shared/core";
import type { PantryData } from "./types";
import { pantryKey } from "./hooks";
import { PantryInventoryPage } from "./InventoryPage";

const emptyPantry: PantryData = {
  items: [],
  shortages: [],
  shopping: [],
  purchases: [],
  movements: [],
};
let catalogRows: CatalogEntryView[];

function response(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

function setup(initial: { pantry?: PantryData; catalog?: CatalogEntryView[] } = {}) {
  let pantry = initial.pantry ?? emptyPantry;
  catalogRows = initial.catalog ?? [];
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  client.setQueryData(pantryKey, pantry);
  client.setQueryData(["catalog"], catalogRows);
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
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/pantry/items" && method === "POST") {
      return response({ id: "item-1", ...JSON.parse(String(init?.body)) }, 201);
    }
    if (path.startsWith("/api/pantry/items/") && method === "PATCH") {
      const patch = JSON.parse(String(init?.body));
      const updated = {
        ...pantry.items.find((item) => item.id === "item-existing"),
        ...patch,
        id: "item-existing",
      };
      pantry = {
        ...pantry,
        items: pantry.items.map((item) =>
          item.id === "item-existing" ? updated : item,
        ),
      };
      return response(updated);
    }
    if (path === "/api/catalog" && method === "POST") {
      const input = JSON.parse(String(init?.body));
      const entry = {
        id: `${input.kind}-new`,
        ...input,
        archivedAt: null,
      };
      catalogRows = [...catalogRows, entry];
      return response(entry, 201);
    }
    if (path.startsWith("/api/catalog/") && method === "PATCH") {
      const id = path.split("/").at(-1);
      catalogRows = catalogRows.map((entry) =>
        entry.id === id ? { ...entry, archivedAt: null } : entry,
      );
      return response(catalogRows.find((entry) => entry.id === id));
    }
    if (path === "/api/catalog") return response(catalogRows);
    if (path === "/api/pantry") return response(pantry);
    return response([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PantryInventoryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetchMock };
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18next.changeLanguage("pt-BR");
});

describe("PantryInventoryPage item setup", () => {
  it("formats archived unit labels without quote placeholders", () => {
    expect(i18next.t("inventory.archivedUnit.message", {
      ns: "pantry",
      lng: "en",
      unit: "package",
    })).toBe("The unit package is archived. Restore this unit to track stock again without changing its history.");
    expect(i18next.t("inventory.archivedUnit.reactivate", {
      ns: "pantry",
      lng: "en",
      unit: "package",
    })).toBe("Restore unit package");
  });

  it("localizes the unavailable unit and optional movement hint", async () => {
    const pantryWithMissingUnit: PantryData = {
      ...emptyPantry,
      items: [{
        id: "item-missing-unit",
        name: "Farinha",
        categoryId: null,
        tagIds: [],
        unitId: "unit-archived",
        locationId: null,
        notes: null,
        tracked: true,
        essential: false,
        occasionalZeroAlert: false,
        lowThreshold: null,
        targetQuantity: null,
        archivedAt: null,
        balance: "2",
        alert: null,
        suggestedQuantity: null,
        conversions: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
      }],
    };
    const { user } = setup({ pantry: pantryWithMissingUnit });
    await user.click(screen.getByRole("button", { name: "Registrar movimentação de estoque para Farinha" }));

    expect(screen.getByRole("option", { name: "Unidade" })).toBeTruthy();
    expect(screen.getByText("Opcional.")).toBeTruthy();
  });

  it("creates a catalog item using only its name", async () => {
    const { user, fetchMock } = setup();
    await user.click(screen.getByRole("button", { name: "Novo item" }));
    const nameInput = screen.getByRole("textbox", { name: "Nome" });
    expect(nameInput.getAttribute("aria-describedby")).toBe("pantry-item-name-hint");
    expect(screen.getByText("Até 160 caracteres.")).toBeTruthy();
    await user.type(nameInput, "Arroz");
    expect(screen.queryByLabelText("Unidade de controle")).toBeNull();
    expect((screen.getByLabelText("Categoria") as HTMLSelectElement).required).toBe(false);
    expect(screen.getAllByRole("button", { name: "Cadastrar item" })).toHaveLength(2);
    await user.click(screen.getAllByRole("button", { name: "Cadastrar item" })[0]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const postCall = fetchMock.mock.calls.find(
      ([input, options]) =>
        String(input) === "/api/pantry/items" && options?.method === "POST",
    );
    expect(postCall).toBeDefined();
    const [path, init] = postCall!;
    expect(path).toBe("/api/pantry/items");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      name: "Arroz",
      categoryId: null,
      tagIds: [],
      locationId: null,
      unitId: null,
      tracked: false,
      essential: false,
      occasionalZeroAlert: false,
      lowThreshold: null,
      targetQuantity: null,
      conversions: [],
    });
  });

  it("requires a unit when balance tracking is enabled and offers inline unit creation", async () => {
    const { user, fetchMock } = setup();
    await user.click(screen.getByRole("button", { name: "Novo item" }));
    await user.click(screen.getByRole("checkbox", { name: "Controlar saldo" }));
    const unitSelect = screen.getByLabelText("Unidade de controle") as HTMLSelectElement;
    expect(unitSelect.required).toBe(true);
    expect(unitSelect.value).toBe("");
    expect(
      screen.getByRole("spinbutton", { name: /Limite de estoque baixo/ }),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Criar unidade" }));
    await user.type(screen.getByRole("textbox", { name: "Nome da opção de unidade" }), "pacote");
    await user.click(screen.getByRole("button", { name: "Salvar opção" }));
    await waitFor(() => expect(unitSelect.value).toBe("unit-new"));
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true);
  });

  it("creates and selects item catalog options without losing the item draft", async () => {
    const { user, fetchMock } = setup();
    await user.click(screen.getByRole("button", { name: "Novo item" }));
    await user.type(screen.getByRole("textbox", { name: "Nome" }), "Café");
    for (const [kind, label] of [["category", "categoria"], ["tag", "etiqueta"], ["location", "local"]] as const) {
      await user.click(screen.getByRole("button", { name: `Criar ${label}` }));
      await user.type(screen.getByRole("textbox", { name: `Nome da opção de ${label}` }), `Novo ${label}`);
      await user.click(screen.getByRole("button", { name: "Salvar opção" }));
      await waitFor(() => expect(screen.getByRole(kind === "tag" ? "checkbox" : "combobox", kind === "tag" ? { name: "Novo etiqueta" } : { name: new RegExp(kind === "category" ? "Categoria" : "Local") })).toBeTruthy());
    }
    await user.click(screen.getByRole("checkbox", { name: "Controlar saldo" }));
    await user.click(screen.getByRole("button", { name: "Criar unidade" }));
    await user.type(screen.getByRole("textbox", { name: "Nome da opção de unidade" }), "pacote");
    await user.click(screen.getByRole("button", { name: "Salvar opção" }));
    await waitFor(() => expect((screen.getByLabelText("Unidade de controle") as HTMLSelectElement).value).toBe("unit-new"));
    await user.click(screen.getByRole("button", { name: "Adicionar ao estoque" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/pantry/items")).toBe(true));
    const body = JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url) === "/api/pantry/items")?.[1]?.body));
    expect(body).toMatchObject({ name: "Café", categoryId: "category-new", tagIds: ["tag-new"], locationId: "location-new", unitId: "unit-new" });
  });

  it("preserves archived category and unit links while editing an existing item", async () => {
    const archivedCatalog: CatalogEntryView[] = [
      { id: "category-old", kind: "category", name: "Mantimentos", archivedAt: "2026-01-01" },
      { id: "unit-old", kind: "unit", name: "pacote", archivedAt: "2026-01-01" },
      { id: "category-active", kind: "category", name: "Higiene", archivedAt: null },
      { id: "unit-active", kind: "unit", name: "unidade", archivedAt: null },
    ];
    const existing: PantryData = {
      ...emptyPantry,
      items: [{
        id: "item-existing",
        name: "Feijão",
        categoryId: "category-old",
        tagIds: [],
        unitId: "unit-old",
        locationId: null,
        notes: null,
        tracked: true,
        essential: true,
        occasionalZeroAlert: false,
        lowThreshold: null,
        targetQuantity: null,
        archivedAt: null,
        balance: "2",
        alert: null,
        suggestedQuantity: null,
        conversions: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
      }],
    };
    const { user, fetchMock } = setup({ pantry: existing, catalog: archivedCatalog });
    await user.click(screen.getByRole("button", { name: "Editar Feijão" }));
    const category = screen.getByLabelText("Categoria") as HTMLSelectElement;
    const unit = screen.getByLabelText("Unidade de controle") as HTMLSelectElement;
    expect(category.value).toBe("category-old");
    expect(unit.value).toBe("unit-old");
    expect(category.selectedOptions[0].textContent).toContain("arquivada");
    expect(unit.selectedOptions[0].textContent).toContain("arquivada");
    expect(category.selectedOptions[0].disabled).toBe(true);
    expect(unit.selectedOptions[0].disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Salvar item" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, options]) => options?.method === "PATCH")).toBe(true));
    const [, patch] = fetchMock.mock.calls.find(([, options]) => options?.method === "PATCH")!;
    expect(JSON.parse(String(patch?.body))).toMatchObject({
      categoryId: "category-old",
      tagIds: [],
      unitId: "unit-old",
      tracked: true,
    });
  });

  it("localizes the untracked balance and keeps stock actions inaccessible for an untracked item", async () => {
    const untracked: PantryData = {
      ...emptyPantry,
      items: [{
        id: "item-free",
        name: "Lâmpada avulsa",
        categoryId: null,
        tagIds: [],
        unitId: "unit-active",
        locationId: null,
        notes: null,
        tracked: false,
        essential: false,
        occasionalZeroAlert: false,
        lowThreshold: null,
        targetQuantity: null,
        archivedAt: null,
        balance: "0",
        alert: "out",
        suggestedQuantity: null,
        conversions: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
      }],
    };
    const catalog: CatalogEntryView[] = [
      { id: "unit-active", kind: "unit", name: "unidade", archivedAt: null },
    ];
    const { user } = setup({ pantry: untracked, catalog });

    expect(screen.getByText("Saldo não controlado")).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.queryByText("unidade")).toBeNull();
    expect(screen.queryByText("Sem estoque")).toBeNull();
    expect(screen.queryByText("Ocasional")).toBeNull();
    expect(screen.queryByText("Essencial")).toBeNull();
    expect(screen.queryByRole("button", { name: "Registrar movimento para Lâmpada avulsa" })).toBeNull();
    await i18next.changeLanguage("en");
    await waitFor(() => expect(screen.getByText("Stock not tracked")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Details for Lâmpada avulsa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record a stock movement for Lâmpada avulsa" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Details for Lâmpada avulsa" }));
    expect(screen.getByRole("group", { name: "Item purchase filters" })).toBeTruthy();
  });

  it("keeps a moved item's unit and conversions when disabling and re-enabling tracking", async () => {
    const units: CatalogEntryView[] = [
      { id: "unit-base", kind: "unit", name: "unidade", archivedAt: null },
      { id: "unit-pack", kind: "unit", name: "pacote", archivedAt: null },
    ];
    const existing: PantryData = {
      ...emptyPantry,
      items: [{
        id: "item-existing",
        name: "Farinha",
        categoryId: null,
        tagIds: [],
        unitId: "unit-base",
        locationId: null,
        notes: null,
        tracked: true,
        essential: false,
        occasionalZeroAlert: false,
        lowThreshold: "2",
        targetQuantity: "6",
        archivedAt: null,
        balance: "3",
        alert: null,
        suggestedQuantity: "3",
        conversions: [{ unitId: "unit-pack", factor: "6" }],
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
      }],
      movements: [{
        id: "movement-1",
        itemId: "item-existing",
        kind: "in",
        quantity: "3",
        baseQuantity: "3",
        unitId: "unit-base",
        occurredOn: "2026-01-01",
        memberId: "member-1",
        notes: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
        purchaseId: null,
        cancelledAt: null,
      }],
    };
    const { user, fetchMock } = setup({ pantry: existing, catalog: units });
    await user.click(screen.getByRole("button", { name: "Editar Farinha" }));
    await user.click(screen.getByRole("checkbox", { name: "Controlar saldo" }));
    expect(screen.getByRole("status").textContent).toContain("A unidade e as conversões serão mantidas");
    await user.click(screen.getByRole("button", { name: "Salvar item" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")).toHaveLength(1));

    const firstPatch = fetchMock.mock.calls.find(([, options]) => options?.method === "PATCH")![1];
    const disabledBody = JSON.parse(String(firstPatch?.body));
    expect(disabledBody.tracked).toBe(false);
    expect(disabledBody).not.toHaveProperty("unitId");
    expect(disabledBody).not.toHaveProperty("conversions");
    await user.click(await screen.findByRole("button", { name: "Editar Farinha" }));
    await user.click(screen.getByRole("checkbox", { name: "Controlar saldo" }));
    expect((screen.getByLabelText("Unidade de controle") as HTMLSelectElement).value).toBe("unit-base");
    await user.click(screen.getByRole("button", { name: "Salvar item" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")).toHaveLength(2));

    const secondPatch = fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")[1][1];
    expect(JSON.parse(String(secondPatch?.body))).toMatchObject({
      tracked: true,
      unitId: "unit-base",
      conversions: [{ unitId: "unit-pack", factor: "6" }],
    });
  });

  it("explains and reactivates an archived historical unit without changing its link", async () => {
    const archivedUnit: CatalogEntryView = {
      id: "unit-old",
      kind: "unit",
      name: "pacote",
      archivedAt: "2026-01-01",
    };
    const existing: PantryData = {
      ...emptyPantry,
      items: [{
        id: "item-existing",
        name: "Farinha",
        categoryId: null,
        tagIds: [],
        unitId: "unit-old",
        locationId: null,
        notes: null,
        tracked: false,
        essential: false,
        occasionalZeroAlert: false,
        lowThreshold: null,
        targetQuantity: null,
        archivedAt: null,
        balance: null,
        alert: null,
        suggestedQuantity: null,
        conversions: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
      }],
      movements: [{
        id: "movement-1",
        itemId: "item-existing",
        kind: "in",
        quantity: "3",
        baseQuantity: "3",
        unitId: "unit-old",
        occurredOn: "2026-01-01",
        memberId: "member-1",
        notes: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        createdByMemberId: "member-1",
        purchaseId: null,
        cancelledAt: null,
      }],
    };
    const { user, fetchMock } = setup({ pantry: existing, catalog: [archivedUnit] });
    await user.click(screen.getByRole("button", { name: "Editar Farinha" }));
    await user.click(screen.getByRole("checkbox", { name: "Controlar saldo" }));

    const unitSelect = screen.getByLabelText("Unidade de controle") as HTMLSelectElement;
    expect(unitSelect.value).toBe("unit-old");
    expect(screen.getByRole("group", { name: "Unidade arquivada" }).textContent).toContain("Reative-a para voltar a controlar o saldo");
    await user.click(screen.getByRole("button", { name: "Reativar unidade “pacote”" }));
    await waitFor(() => expect(unitSelect.selectedOptions[0].disabled).toBe(false));
    const catalogPatch = fetchMock.mock.calls.find(
      ([input, options]) => String(input) === "/api/catalog/unit-old" && options?.method === "PATCH",
    );
    expect(catalogPatch).toBeDefined();
    expect(JSON.parse(String(catalogPatch?.[1]?.body))).toEqual({ archived: false });
    expect(unitSelect.value).toBe("unit-old");

    await user.click(screen.getByRole("button", { name: "Salvar item" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, options]) => options?.method === "PATCH" && String(options.body).includes("tracked"))).toBe(true));
    const itemPatch = fetchMock.mock.calls.find(
      ([input]) => String(input) === "/api/pantry/items/item-existing",
    );
    expect(itemPatch).toBeDefined();
    expect(JSON.parse(String(itemPatch?.[1]?.body))).toMatchObject({
      tracked: true,
      unitId: "unit-old",
    });
  });
});
