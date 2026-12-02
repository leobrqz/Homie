// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { AgendaPage } from "./AgendaPage";
import { useTasks } from "../tasks/hooks";
import { useFinance } from "../finance/hooks";
import { usePantry } from "../pantry/hooks";
import { useLocalContext } from "../local-context/hooks";

vi.mock("../tasks/hooks", () => ({ useTasks: vi.fn() }));
vi.mock("../finance/hooks", () => ({ useFinance: vi.fn() }));
vi.mock("../pantry/hooks", () => ({ usePantry: vi.fn() }));
vi.mock("../local-context/hooks", () => ({ useLocalContext: vi.fn() }));
vi.mock("../../../shared/dates", () => ({
  todayInTimezone: () => "2026-12-02",
  addDays: (value: string, days: number) => {
    const date = new Date(`${value}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  },
}));

const tasksMock = vi.mocked(useTasks);
const financeMock = vi.mocked(useFinance);
const pantryMock = vi.mocked(usePantry);
const contextMock = vi.mocked(useLocalContext);

describe("AgendaPage monthly calendar", () => {
  beforeEach(() => {
    localStorage.setItem("ourhome.language", "pt-BR");
    tasksMock.mockReturnValue({ data: { tasks: [
      { id: "task-one", title: "Revisar telhado", dueOn: "2027-01-06", status: "todo", overdue: false, alertDays: 0 },
      { id: "task-two", title: "Separar recibos", dueOn: "2027-01-06", status: "doing", overdue: false, alertDays: 0 },
    ] }, isLoading: false, isError: false } as never);
    financeMock.mockReturnValue({ data: { charges: [] }, isLoading: false, isError: false } as never);
    pantryMock.mockReturnValue({ data: { items: [], shortages: [] }, isLoading: false, isError: false } as never);
    contextMock.mockReturnValue({ data: { context: { timezone: "America/Sao_Paulo" } }, isLoading: false } as never);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

  it("navigates across year boundaries and opens all dated records in the selected day", () => {
    render(<MemoryRouter><AgendaPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Calendário" }));
    expect(screen.getByText("dezembro de 2026")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Próximo mês" }));
    expect(screen.getByText("janeiro de 2027")).toBeTruthy();
    const day = screen.getByRole("button", { name: /6 de janeiro, 2 compromissos/ });
    fireEvent.click(day);
    expect(screen.getByRole("link", { name: /Revisar telhado/ }).getAttribute("href")).toBe("/tarefas?id=task-one");
    expect(screen.getByRole("link", { name: /Separar recibos/ }).getAttribute("href")).toBe("/tarefas?id=task-two");
    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    expect(screen.getByText("dezembro de 2026")).toBeTruthy();
  });
});
