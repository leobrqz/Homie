// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";
import i18n, { changeAppLanguage } from "../../i18n";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  windowsUpdateBridge: null as unknown,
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
  catalog: [] as { id: string; kind: string; name: string; archivedAt: string | null }[],
}));

vi.mock("../updates/windows-update-contract", () => ({
  getWindowsUpdateBridge: () => mocks.windowsUpdateBridge,
}));

vi.mock("../../lib/api", () => ({
  api: mocks.api,
  isNativeApp: () => false,
}));

vi.mock("../local-context/hooks", () => ({
  useLocalContext: () => ({ data: mocks.context }),
  useMembers: () => ({ data: [] }),
  useCatalog: () => ({ data: mocks.catalog }),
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
  afterEach(async () => {
    cleanup();
    mocks.windowsUpdateBridge = null;
    await changeAppLanguage("pt-BR");
  });

  beforeEach(() => {
    mocks.api.mockReset().mockResolvedValue(mocks.context);
    mocks.context.context.timezone = "Europe/Lisbon";
    mocks.catalog = [];
  });

  it("preserves an already configured timezone outside the preset list", async () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.household", { ns: "settings" }) }));

    const selector = screen.getByRole("combobox");
    expect(selector).toHaveProperty("value", "Europe/Lisbon");
    expect(screen.getByRole("option", { name: i18n.t("timezone.current", { ns: "settings", timezone: "Europe/Lisbon" }) })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Fuso horário" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.save.changes", { ns: "settings" }) }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/api/household", {
      method: "PATCH",
      body: { name: "Casa", timezone: "Europe/Lisbon" },
    }));
  });

  it("shows friendly Portuguese labels and submits the selected IANA ID", async () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.household", { ns: "settings" }) }));

    const selector = screen.getByRole("combobox");
    expect(screen.getByRole("option", { name: i18n.t("timezone.saoPaulo", { ns: "settings" }) }).getAttribute("value")).toBe("America/Sao_Paulo");
    fireEvent.change(selector, { target: { value: "America/Manaus" } });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.save.changes", { ns: "settings" }) }));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/api/household", {
      method: "PATCH",
      body: { name: "Casa", timezone: "America/Manaus" },
    }));
  });

  it("offers the Windows update panel in desktop settings when the secure bridge exists", async () => {
    const getState = vi.fn().mockResolvedValue({
      status: "idle",
      currentVersion: "0.1.4",
      availableVersion: null,
      progress: null,
      error: null,
    });
    mocks.windowsUpdateBridge = {
        getState,
        check: vi.fn(),
        download: vi.fn(),
        installAndRestart: vi.fn(),
        subscribe: vi.fn(() => () => undefined),
    };
    renderSettings();

    fireEvent.click(screen.getByRole("button", { name: "Atualizações" }));
    expect(screen.getByRole("heading", { name: "Atualizações do aplicativo Windows" })).toBeTruthy();
    await waitFor(() => expect(getState).toHaveBeenCalledOnce());
  });

  it("localizes household, resident, and payment instrument labels in English", async () => {
    await changeAppLanguage("en");
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.household", { ns: "settings" }) }));

    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByLabelText("Household name")).toHaveProperty("value", "Casa");
    expect(screen.getByRole("combobox")).toBeTruthy();
    expect(screen.getByText("Choose the city or region that represents the household time zone.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Residents" }));
    expect(screen.getByLabelText("Resident name")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Payment instruments" }));
    expect(screen.getByLabelText("Cardholder")).toBeTruthy();
    expect(screen.getByLabelText("Last four digits")).toBeTruthy();
  });
});

describe("catalog editor recovery", () => {
  afterEach(async () => {
    cleanup();
    await changeAppLanguage("pt-BR");
  });

  beforeEach(() => {
    mocks.api.mockReset().mockResolvedValue(mocks.context);
    mocks.catalog = [];
  });

  it("keeps an edited catalog draft open when saving fails", async () => {
    mocks.catalog = [{ id: "category-1", kind: "category", name: "Alimentação", archivedAt: null }];
    mocks.api.mockRejectedValueOnce(new Error("Falha ao salvar"));
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Categorias" }));
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    const input = screen.getByRole("textbox", { name: "Nome da opção" });
    fireEvent.change(input, { target: { value: "Mercado" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Falha ao salvar"));
    expect(screen.getByRole("textbox", { name: "Nome da opção" })).toHaveProperty("value", "Mercado");
  });

  it("hides optional suggestions that already exist in the catalog", () => {
    mocks.catalog = [{ id: "category-1", kind: "category", name: "Food", archivedAt: null }];
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Categorias" }));

    expect(screen.queryByLabelText("Alimentação")).toBeNull();
    expect(screen.getByLabelText("Higiene")).toBeTruthy();
    expect(screen.getByLabelText("Limpeza")).toBeTruthy();
  });
});

describe("Settings navigation and language preference", () => {
  afterEach(async () => {
    cleanup();
    await changeAppLanguage("pt-BR");
  });

  it("groups settings sections and shows the active language in General", async () => {
    renderSettings();

    expect(screen.getByText("Preferências")).toBeTruthy();
    expect(screen.getByText("Casa", { selector: ".settings-nav-label" })).toBeTruthy();
    expect(screen.getByText("Cadastros")).toBeTruthy();
    expect(screen.getByText("Acesso e atualizações")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Geral" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Português (Brasil)" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("updates the selected language label state", async () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "English" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByRole("button", { name: "Português (Brasil)" }).getAttribute("aria-pressed")).toBe("false");
  });
});
