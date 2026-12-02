import "../../i18n";
import i18next from "../../i18n";
import { describe, expect, it } from "vitest";

describe("agenda locale catalog", () => {
  it("translates primary page, status, and alert labels in both languages", () => {
    const pt = i18next.getFixedT("pt-BR", "agenda");
    const en = i18next.getFixedT("en", "agenda");

    expect(pt("page.title")).toBe("Agenda e alertas");
    expect(pt("entry.task.overdue")).toBe("Prazo vencido");
    expect(pt("alert.stock.low", { balance: "2 kg" })).toBe("Saldo baixo: 2 kg");
    expect(pt("view.calendar")).toBe("Calendário");
    expect(pt("month.next")).toBe("Próximo");
    expect(pt("empty.day")).toBe("Nenhum compromisso neste dia.");
    expect(en("page.title")).toBe("Calendar and alerts");
    expect(en("entry.task.overdue")).toBe("Task overdue");
    expect(en("alert.stock.low", { balance: "2 kg" })).toBe("Low stock: 2 kg");
    expect(en("view.calendar")).toBe("Calendar");
    expect(en("month.next")).toBe("Next");
    expect(en("empty.day")).toBe("No appointments on this day.");
  });
});
