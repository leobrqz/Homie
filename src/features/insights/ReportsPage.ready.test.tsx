import "../../i18n";
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { ReportsPage } from "./InsightsPages";

function response(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

interface RequestedQuery {
  from?: string;
  to?: string;
  pageSize?: number;
  type?: string[];
  status?: string[];
  groupBy?: string;
}

function queryOf(path: string): RequestedQuery {
  return JSON.parse(decodeURIComponent(path.split("?q=")[1] ?? "{}")) as RequestedQuery;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ready reports", () => {
  it("opens on household summaries and requests complete period counts from history", async () => {
    const requestedHistory: RequestedQuery[] = [];
    const requestedReports: RequestedQuery[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.startsWith("/api/fields?scope=")) return response([]);
      if (path === "/api/catalog" || path === "/api/members") return response([]);
      if (path === "/api/local-context") return response({ setupRequired: false, context: { householdId: "home", householdName: "Casa", timezone: "America/Sao_Paulo", memberId: "member", memberName: "Ana" } });
      if (path === "/api/pantry") return response({ items: [{ id: "rice", name: "Arroz", tracked: true, balance: "2", unitId: null }], shortages: [], shopping: [], purchases: [], movements: [] });
      if (path === "/api/views?scope=report") return response([]);
      if (path.startsWith("/api/reports?")) {
        const query = queryOf(path);
        requestedReports.push(query);
        const label = query.groupBy === "month" ? "2026-11" : query.groupBy === "category" ? "Mercearia" : "Mercado Central";
        return response({ metric: "spending", groups: [{ key: label, label, value: 12345, unit: "cents", count: 2, incomplete: false, recordIds: [] }], rows: [] });
      }
      if (path.startsWith("/api/history?")) {
        const query = queryOf(path);
        requestedHistory.push(query);
        const type = (query.type as string[])[0];
        const status = (query.status as string[] | undefined)?.[0];
        const totals: Record<string, number> = { purchase: 4, shortage: status === "open" ? 3 : 2, movement: 6, activity: 5 };
        const title = type === "purchase" ? "Compra semanal" : type === "shortage" ? "Falta de leite" : type === "movement" ? "Arroz: in" : "Limpeza da cozinha";
        return response({ rows: [{ id: `${type}-${status ?? ""}`, type, title, status: status ?? "in", occurredOn: "2026-11-20", paidOn: null, createdAt: "2026-11-20T12:00:00.000Z", createdByMemberId: "member", createdByName: "Ana", personId: "member", personName: "Ana", personRole: "executor", payerMemberId: null, payerName: null, itemId: null, quantity: type === "movement" ? "2" : null, unitId: null, unitName: "kg", categoryId: null, categoryName: null, storeId: null, storeName: null, paymentMethodId: null, paymentMethodName: null, instrumentId: null, instrumentName: null, amountCents: type === "purchase" ? 12345 : null, amountComplete: true, source: { id: "record", path: "/compras?id=record" }, fieldScope: "item", fields: {} }], total: totals[type] });
      }
      throw new Error(`Unexpected test request: ${path}`);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><ReportsPage /></MemoryRouter></QueryClientProvider>);

    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { name: "Gastos ao longo do tempo" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Visões prontas" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Gastos por categoria" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Compras por loja" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Faltas" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Movimentações de estoque" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Atividades" })).toBeTruthy();
    expect((await screen.findAllByText((content, element) => element?.tagName === "TD" && content.includes("123,45"))).length).toBeGreaterThan(0);
    expect(screen.getByText("Mercado Central")).toBeTruthy();
    expect(screen.getByText("Limpeza da cozinha")).toBeTruthy();
    expect(screen.getByText("3", { selector: ".ready-kpi-pair strong" })).toBeTruthy();
    expect(requestedHistory).toHaveLength(5);
    expect(requestedHistory.every((query) => query.from && query.to && query.pageSize === 5)).toBe(true);
    expect(requestedHistory.some((query) => query.type?.[0] === "activity" && query.status?.[0] === "valid")).toBe(true);
    expect(requestedHistory.some((query) => query.type?.[0] === "shortage" && query.status?.[0] === "resolved")).toBe(true);
    expect(requestedReports.some((query) => query.groupBy === "store" && query.type?.[0] === "purchase")).toBe(true);
    expect(screen.getByText(/Estoque atual acompanhado/)).toBeTruthy();
    await user.click(screen.getByText("Personalizar relatório"));
    expect(await screen.findByRole("combobox", { name: "Visões salvas" })).toBeTruthy();
    const initialFrom = requestedHistory[0]?.from;
    await user.selectOptions(screen.getByRole("combobox", { name: "Período inicial" }), "30");
    await waitFor(() => expect(requestedHistory.some((query) => query.from !== initialFrom)).toBe(true));
  });
});
