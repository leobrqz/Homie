// @vitest-environment jsdom
import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryRow } from "../../../shared/insights";
import i18n from "../../i18n";
import { ActivityPage } from "./ActivityPage";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", () => ({ api }));
vi.mock("../local-context/hooks", () => ({
  useLocalContext: () => ({ data: { context: { timezone: "America/Sao_Paulo" } } }),
}));

function historyRow(fields: Partial<HistoryRow> = {}): HistoryRow {
  return {
    id: "purchase-1",
    type: "purchase",
    title: "Arroz",
    reason: null,
    occurredOn: "2026-12-01",
    paidOn: "2026-12-01",
    createdAt: "2026-12-01T12:00:00.000Z",
    createdByMemberId: "m1",
    createdByName: "Ana",
    personId: "m1",
    personName: "Ana",
    personRole: "buyer",
    payerMemberId: "m1",
    payerName: "Ana",
    itemId: "item-1",
    quantity: "1",
    unitId: "unit-1",
    unitName: "kg",
    categoryId: "food",
    categoryName: "Alimentos",
    storeId: null,
    storeName: null,
    paymentMethodId: null,
    paymentMethodName: null,
    instrumentId: null,
    instrumentName: null,
    amountCents: 2500,
    amountComplete: true,
    status: "direct",
    source: { id: "purchase-1", path: "/compras?id=purchase-1" },
    fieldScope: "purchase",
    fields: {},
    ...fields,
  };
}

function mockSuccessfulApi(rows: HistoryRow[] = [historyRow()]) {
  api.mockImplementation((path: string) => {
    if (path.startsWith("/api/finance/summary")) {
      return Promise.resolve({ month: "2026-12", paidCents: 2500, receivedCents: 0 });
    }
    const query = JSON.parse(decodeURIComponent(path.split("?q=")[1])) as { recordId?: string };
    if (query.recordId) {
      const row = rows.find((candidate) => candidate.id === query.recordId);
      return Promise.resolve({ rows: row ? [row] : [], total: row ? 1 : 0 });
    }
    return Promise.resolve({ rows, total: rows.length });
  });
}

function renderActivity(entry = "/historico", mobile = false, savedRegistration?: string) {
  vi.stubGlobal("matchMedia", vi.fn().mockImplementation((media: string) => ({
    matches: media === "(max-width: 650px)" ? mobile : false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (frame: number) =>
    window.clearTimeout(frame),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [pathname, search] = entry.split("?");
  const router = createMemoryRouter([
    {
      path: "/historico",
      element: <div className="main-column"><ActivityPage /></div>,
    },
    { path: "/compras", element: <h1>Compra de origem</h1> },
  ], {
    initialEntries: [{
      pathname,
      search: search ? `?${search}` : "",
      state: savedRegistration ? { savedRegistration } : null,
    }],
  });
  render(<StrictMode><QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider></StrictMode>);
  return router;
}

async function goBack(router: ReturnType<typeof renderActivity>) {
  await act(async () => { await router.navigate(-1); });
}

describe("ActivityPage", () => {
  beforeEach(async () => {
    api.mockReset();
    mockSuccessfulApi();
    await i18n.changeLanguage("pt-BR");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("closes mobile detail with history back and restores filters and row focus", async () => {
    const router = renderActivity("/historico?q=arroz&scope=food", true);
    const row = await screen.findByRole("button", { name: /^Arroz/ });
    fireEvent.click(row);
    expect(await screen.findByRole("dialog")).toBeTruthy();

    await goBack(router);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect((screen.getByRole("searchbox", { name: "Buscar na atividade" }) as HTMLInputElement).value).toBe("arroz");
    expect(screen.getByRole("button", { name: "Alimentos" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Arroz/ })),
    );
  });

  it("does not reopen a detail after its mobile close button and another back", async () => {
    const router = renderActivity("/historico", true);
    fireEvent.click(await screen.findByRole("button", { name: /^Arroz/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Voltar à lista" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await goBack(router);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(router.state.location.search).toBe("");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Arroz/ })),
    );
  });

  it("shows the saved confirmation inside the mobile detail without duplicating it", async () => {
    mockSuccessfulApi([historyRow({ id: "cash-1", type: "cash", title: "Reembolso" })]);
    renderActivity("/historico?registro=cash-1", true, "cash-1");
    const dialog = await screen.findByRole("dialog");

    await waitFor(() => {
      expect(dialog.querySelector(".activity-saved")?.textContent).toBe("Registro salvo.");
    });
    expect(screen.getAllByText("Registro salvo.")).toHaveLength(1);
    expect(document.querySelector(".activity-list-column .activity-saved")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Voltar à lista" }));
    await waitFor(() => {
      expect(document.querySelector(".activity-list-column .activity-saved")?.textContent).toBe("Registro salvo.");
    });
    expect(screen.getAllByText("Registro salvo.")).toHaveLength(1);
  });

  it.each([false, true])("restores scroll and origin focus when returning from an origin (mobile=%s)", async (mobile) => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    vi.stubGlobal("scrollY", 640);
    const router = renderActivity("/historico?q=arroz&scope=food", mobile);
    const scroller = document.querySelector<HTMLElement>(".main-column")!;
    scroller.scrollTop = 480;
    fireEvent.click(await screen.findByRole("button", { name: /^Arroz/ }));
    const originBefore = await screen.findByRole("link", { name: /Abrir registro de origem/ });
    const dialogBefore = document.querySelector<HTMLElement>(".activity-dialog");
    if (dialogBefore) dialogBefore.scrollTop = 120;
    fireEvent.click(originBefore);
    expect(await screen.findByText("Compra de origem")).toBeTruthy();

    await goBack(router);

    const origin = await screen.findByRole("link", { name: /Abrir registro de origem/ });
    await waitFor(() => {
      expect(document.querySelector<HTMLElement>(".main-column")?.scrollTop).toBe(480);
      expect(scrollTo).toHaveBeenCalledWith(0, 640);
      expect(document.querySelector<HTMLElement>(".activity-dialog")?.scrollTop ?? 0).toBe(mobile ? 120 : 0);
      expect(document.activeElement).toBe(origin);
    });
    expect((screen.getByRole("searchbox", { name: "Buscar na atividade" }) as HTMLInputElement).value).toBe("arroz");
    expect(screen.getByRole("button", { name: "Alimentos" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: mobile ? "Voltar à lista" : "Fechar detalhes" }));
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /Abrir registro de origem/ })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Arroz/ }));
    });
  });

  it("replaces the open detail when selecting another row and closes B without reopening A", async () => {
    mockSuccessfulApi([
      historyRow({ id: "purchase-a", title: "Compra A" }),
      historyRow({ id: "purchase-b", title: "Compra B" }),
    ]);
    renderActivity();
    fireEvent.click(await screen.findByRole("button", { name: /^Compra A/ }));
    expect((await screen.findByRole("heading", { name: "Compra A" })).textContent).toBe("Compra A");
    fireEvent.click(screen.getByRole("button", { name: /^Compra B/ }));
    expect((await screen.findByRole("heading", { name: "Compra B" })).textContent).toBe("Compra B");

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(document.querySelector(".activity-detail")).toBeNull());
    expect(document.querySelector(".activity-detail")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Compra B/ })),
    );
  });

  it("closes a replacement opened from a deep link without returning to its previous detail", async () => {
    mockSuccessfulApi([
      historyRow({ id: "purchase-a", title: "Compra A" }),
      historyRow({ id: "purchase-b", title: "Compra B" }),
    ]);
    const router = renderActivity("/historico?registro=purchase-a");
    expect((await screen.findByRole("heading", { name: "Compra A" })).textContent).toBe("Compra A");
    fireEvent.click(screen.getByRole("button", { name: /^Compra B/ }));
    expect((await screen.findByRole("heading", { name: "Compra B" })).textContent).toBe("Compra B");

    fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }));

    await waitFor(() => expect(document.querySelector(".activity-detail")).toBeNull());
    expect(router.state.location.pathname).toBe("/historico");
    expect(router.state.location.search).toBe("");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Compra B/ })),
    );
  });

  it("uses the household timezone for line metadata and the detail timestamp", async () => {
    mockSuccessfulApi([historyRow({
      occurredOn: "2026-12-01",
      createdAt: "2026-12-02T02:30:00.000Z",
    })]);
    renderActivity();
    const row = await screen.findByRole("button", { name: /^Arroz/ });
    expect(row.textContent).toContain("registrado em 23:30");
    expect(row.textContent).not.toContain("2 de dez.");

    fireEvent.click(row);

    const recorded = await screen.findByText("Registrado");
    const expected = new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "America/Sao_Paulo",
    }).format(new Date("2026-12-02T02:30:00.000Z"));
    expect(recorded.parentElement?.querySelector("dd")?.textContent).toBe(expected);
  });

  it("offers a working recovery when the active filters have no results", async () => {
    mockSuccessfulApi([]);
    const router = renderActivity("/historico?q=nada&scope=money&direction=in");

    expect(await screen.findByText("Ajuste a busca ou limpe os filtros para ver outros registros.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));

    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect((screen.getByRole("searchbox", { name: "Buscar na atividade" }) as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Tudo" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("group", { name: "Tipo de movimentação" })).toBeNull();
  });

  it("shows a recoverable error when a deep-linked detail cannot load", async () => {
    let shouldFail = true;
    api.mockImplementation((path: string) => {
      if (path.startsWith("/api/finance/summary")) {
        return Promise.resolve({ month: "2026-12", paidCents: 0, receivedCents: 0 });
      }
      const query = JSON.parse(decodeURIComponent(path.split("?q=")[1])) as { recordId?: string };
      if (query.recordId) {
        if (shouldFail) return Promise.reject(new Error("offline"));
        return Promise.resolve({ rows: [historyRow({ id: "missing", title: "Registro recuperado" })], total: 1 });
      }
      return Promise.resolve({ rows: [], total: 0 });
    });
    renderActivity("/historico?registro=missing");

    expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível carregar os detalhes.");
    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByRole("heading", { name: "Registro recuperado" })).toBeTruthy();
  });
});
