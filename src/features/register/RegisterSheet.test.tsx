// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RegisterSheet } from "./RegisterSheet";
import { parseCashAmountCents } from "./parse-money";

const api = vi.hoisted(() => vi.fn());
const household = vi.hoisted(() => ({ timezone: "America/Sao_Paulo" }));
vi.mock("../../lib/api", () => ({ api }));
vi.mock("../local-context/hooks", () => ({ useCatalog: () => ({ data: [] }), useLocalContext: () => ({ data: { context: { timezone: household.timezone } } }) }));

function LocationProbe() { const location = useLocation(); return <output>{location.pathname}{location.search}|{JSON.stringify(location.state)}</output>; }

describe("RegisterSheet", () => {
  beforeEach(() => { api.mockReset(); });
  afterEach(() => cleanup());
  it("saves an occasional expense with an idempotency key and opens its history record", async () => {
    api.mockResolvedValue({ id: "cash-1" });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const close = vi.fn();
    render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={["/"]}><LocationProbe/><Routes><Route path="*" element={<RegisterSheet members={[{ id: "m1", name: "Ana" }]} activeMemberId="m1" onClose={close} />} /></Routes></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /saída avulsa/i }));
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Gás" } });
    fireEvent.change(screen.getByLabelText("Valor (R$)"), { target: { value: "95,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar registro" }));
    await waitFor(() => expect(api).toHaveBeenCalledOnce());
    const [path, options] = api.mock.calls[0];
    expect(path).toBe("/api/finance/cash-entries");
    expect(options.headers["idempotency-key"]).toBeTruthy();
    expect(options.body).toMatchObject({ direction: "out", title: "Gás", amountCents: 9550, memberId: "m1" });
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText('/historico?registro=cash-1|{"savedRegistration":"cash-1"}')).toBeTruthy());
  });

  it("closes on Escape", () => {
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RegisterSheet members={[]} activeMemberId="" onClose={close} /></MemoryRouter></QueryClientProvider>);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("starts on the household's civil date and rejects malformed or sub-cent amounts", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-04T02:00:00.000Z"));
      render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RegisterSheet members={[]} activeMemberId="" onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
      fireEvent.click(screen.getByRole("button", { name: /saída avulsa/i }));
      expect((screen.getByLabelText("Data") as HTMLInputElement).value).toBe("2026-12-03");
    } finally { cleanup(); vi.useRealTimers(); }
  });

  it.each([
    ["95,50", "pt-BR", 9550], ["1.234,5", "pt-BR", 123450],
    ["95.50", "en", 9550], ["1,234.5", "en", 123450],
  ] as const)("parses %s in %s without losing cent precision", async (value, locale, expected) => {
    expect(parseCashAmountCents(value, locale)).toBe(expected);
  });

  it.each(["1,234", "1e3", "0x20", "12,345", "-1,00", ".50"]) ("rejects malformed PT-BR amount %s", async (value) => {
    expect(parseCashAmountCents(value, "pt-BR")).toBeNull();
  });

  it("keeps the draft when validation reports an error", async () => {
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RegisterSheet members={[]} activeMemberId="" onClose={close} /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /saída avulsa/i }));
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Gás" } });
    fireEvent.change(screen.getByLabelText("Valor (R$)"), { target: { value: "1,234" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar registro" }));
    await screen.findByRole("alert");
    expect((screen.getByLabelText("Valor (R$)") as HTMLInputElement).value).toBe("1,234");
    expect(close).not.toHaveBeenCalled();
  });

  it("ignores Escape, backdrop, and close-button attempts while saving", async () => {
    let resolveRequest!: (value: { id: string }) => void;
    api.mockReturnValue(new Promise((resolve) => { resolveRequest = resolve; }));
    const close = vi.fn();
    const { container } = render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RegisterSheet members={[]} activeMemberId="" onClose={close} /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /saída avulsa/i }));
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Gás" } });
    fireEvent.change(screen.getByLabelText("Valor (R$)"), { target: { value: "95,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar registro" }));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Fechar registro" }));
    fireEvent.mouseDown(container.querySelector(".register-backdrop")!);
    expect(close).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Descrição") as HTMLInputElement).value).toBe("Gás");
    await act(async () => { resolveRequest({ id: "saved" }); });
  });

  it("preserves the draft after a service failure", async () => {
    api.mockRejectedValue(new Error("offline"));
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RegisterSheet members={[]} activeMemberId="" onClose={close} /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /saída avulsa/i }));
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Feira" } });
    fireEvent.change(screen.getByLabelText("Valor (R$)"), { target: { value: "80,25" } });
    const date = (screen.getByLabelText("Data") as HTMLInputElement).value;
    fireEvent.click(screen.getByRole("button", { name: "Salvar registro" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Seus dados continuam no formulário");
    expect((screen.getByLabelText("Descrição") as HTMLInputElement).value).toBe("Feira");
    expect((screen.getByLabelText("Valor (R$)") as HTMLInputElement).value).toBe("80,25");
    expect((screen.getByLabelText("Data") as HTMLInputElement).value).toBe(date);
    expect(close).not.toHaveBeenCalled();
  });

  it("shows a localized API cause and preserves the draft", async () => {
    api.mockRejectedValue(Object.assign(new Error("invalid actor"), { code: "invalid_actor" }));
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RegisterSheet members={[{ id: "m1", name: "Ana" }]} activeMemberId="m1" onClose={close} /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /entrada avulsa/i }));
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Conta de água" } });
    fireEvent.change(screen.getByLabelText("Valor (R$)"), { target: { value: "75,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar registro" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Escolha um morador ativo da casa.");
    expect((screen.getByLabelText("Descrição") as HTMLInputElement).value).toBe("Conta de água");
    expect((screen.getByLabelText("Valor (R$)") as HTMLInputElement).value).toBe("75,00");
    expect(close).not.toHaveBeenCalled();
  });

  it.each([
    [/registrar compra/i, "/compras?action=nova|null"],
    [/registrar consumo/i, "/estoque?action=consume|null"],
    [/registrar perda/i, "/estoque?action=loss|null"],
    [/registrar falta/i, "/faltas?action=registrar|null"],
    [/criar tarefa/i, "/tarefas?action=novo|null"],
    [/registrar atividade feita/i, "/tarefas?action=atividade|null"],
    [/registrar conta/i, "/contas?action=nova&status=abertas|null"],
  ])("opens a direct form for %s", async (name, location) => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/"]}><LocationProbe/><RegisterSheet members={[]} activeMemberId="" onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByText(location)).toBeTruthy();
  });
});
